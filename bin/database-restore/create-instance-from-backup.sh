#!/usr/bin/env bash
#
# Create a new RDS instance from a backup, with the settings of the current instance.
# See docs/Operations/database-herstellen.md for when and how to use it.
#
# It only creates a new instance. It never renames, changes or deletes an existing one,
# and it creates nothing until you type the name of the new instance to confirm.
#
# Usage:
#   create-instance-from-backup.sh list
#   create-instance-from-backup.sh create --name NAME --time 2026-01-31T13:45:00Z [--temporary]
#   create-instance-from-backup.sh create --name NAME --snapshot ID [--temporary]
#
# Options:
#   --source ID     instance to restore; default: the instance in the SSM parameter of this project
#   --name NAME     name of the new instance
#   --time TIME     restore to this moment, in UTC
#   --snapshot ID   restore this snapshot (identifier or ARN, see 'list')
#   --temporary     no deletion protection and no automated backups, so it is easy to delete
#
# Requires: awscli v2 + jq, with credentials for the right account already active.

set -euo pipefail

REGION="${AWS_REGION:-eu-central-1}"
ARN_PARAMETER="/mijn-services/internal/database/arn"

fail() {
  echo "ERROR: $*" >&2
  exit 1
}

usage() {
  sed -n '/^# Usage:/,/^# Requires:/p' "$0" | sed 's/^# \{0,1\}//'
}

rds() {
  aws rds "$@" --region "${REGION}" --output json
}

# Timestamps come back with fractions and an offset, which jq can't parse.
to_epoch() {
  jq -rn --arg t "$1" '$t | sub("\\.[0-9]+"; "") | sub("\\+00:00$"; "Z") | fromdateiso8601'
}

# The settings that must be the same on both instances, one per line.
settings() {
  jq -r --argjson temporary "$2" '.DBInstances[0] | {
    "engine version": .EngineVersion,
    "instance class": .DBInstanceClass,
    "storage type": .StorageType,
    "storage (GiB)": .AllocatedStorage,
    "max storage (GiB)": .MaxAllocatedStorage,
    "multi-AZ": .MultiAZ,
    "public": .PubliclyAccessible,
    "KMS key": .KmsKeyId,
    "subnet group": .DBSubnetGroup.DBSubnetGroupName,
    "security groups": ([.VpcSecurityGroups[].VpcSecurityGroupId] | sort | join(",")),
    "parameter group": .DBParameterGroups[0].DBParameterGroupName,
    "option group": .OptionGroupMemberships[0].OptionGroupName,
    "deletion protection": (if $temporary then "n/a" else .DeletionProtection end),
    "backup retention (days)": (if $temporary then "n/a" else .BackupRetentionPeriod end)
  } | to_entries[] | "\(.key): \(.value)"' <<< "$1"
}

COMMAND="${1:-}"
[ $# -gt 0 ] && shift
SOURCE="" NAME="" TIME="" SNAPSHOT="" TEMPORARY=false

while [ $# -gt 0 ]; do
  case "$1" in
    --source|--name|--time|--snapshot)
      [ -n "${2:-}" ] || fail "$1 requires a value"
      case "$1" in
        --source) SOURCE="$2" ;;
        --name) NAME="$2" ;;
        --time) TIME="$2" ;;
        --snapshot) SNAPSHOT="$2" ;;
      esac
      shift 2
      ;;
    --temporary)
      TEMPORARY=true
      shift
      ;;
    *)
      fail "Unknown option: $1"
      ;;
  esac
done

case "${COMMAND}" in
  list) ;;
  create)
    [[ "${NAME}" =~ ^[a-z]([a-z0-9]|-[a-z0-9])*$ && ${#NAME} -le 63 ]] \
      || fail "--name is required: lowercase letters, digits and single hyphens, starting with a letter, at most 63 characters"
    if [ -n "${TIME}" ] && [ -n "${SNAPSHOT}" ]; then fail "Use --time or --snapshot, not both"; fi
    if [ -z "${TIME}" ] && [ -z "${SNAPSHOT}" ]; then fail "--time or --snapshot is required"; fi
    if [ -n "${TIME}" ]; then
      [[ "${TIME}" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$ ]] \
        || fail "--time must be in UTC and look like 2026-01-31T13:45:00Z"
    fi
    ;;
  *)
    usage >&2
    exit 1
    ;;
esac

ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"

if [ -z "${SOURCE}" ]; then
  SOURCE="$(aws ssm get-parameter --region "${REGION}" --name "${ARN_PARAMETER}" --query Parameter.Value --output text)"
  SOURCE="${SOURCE##*:}"
fi

SOURCE_JSON="$(rds describe-db-instances --db-instance-identifier "${SOURCE}")" \
  || fail "Could not read instance '${SOURCE}'. Its settings are needed to create the new one."

WINDOW="$(rds describe-db-instance-automated-backups --db-instance-identifier "${SOURCE}")"
EARLIEST="$(jq -r '[.DBInstanceAutomatedBackups[] | select(.Status == "active")][0].RestoreWindow.EarliestTime // empty' <<< "${WINDOW}")"
LATEST="$(jq -r '[.DBInstanceAutomatedBackups[] | select(.Status == "active")][0].RestoreWindow.LatestTime // empty' <<< "${WINDOW}")"

if [ "${COMMAND}" = "list" ]; then
  echo "Account:       ${ACCOUNT}"
  echo "Instance:      ${SOURCE}"
  if [ -n "${EARLIEST}" ] && [ -n "${LATEST}" ]; then
    echo "Point in time: ${EARLIEST} to ${LATEST}"
  else
    echo "Point in time: not available"
  fi
  echo "Snapshots:"
  for type in awsbackup automated manual; do
    rds describe-db-snapshots --db-instance-identifier "${SOURCE}" --snapshot-type "${type}" \
      | jq -r --arg type "${type}" '.DBSnapshots | sort_by(.SnapshotCreateTime // "") | reverse[]
          | "  \(.SnapshotCreateTime // "in progress")  \($type)  \(.DBSnapshotIdentifier)"'
  done
  exit 0
fi

if EXISTING="$(rds describe-db-instances --db-instance-identifier "${NAME}" 2>&1)"; then
  fail "Instance '${NAME}' already exists"
elif [[ "${EXISTING}" != *DBInstanceNotFound* ]]; then
  fail "Could not check whether '${NAME}' exists: ${EXISTING}"
fi

if [ -n "${TIME}" ]; then
  if [ -z "${EARLIEST}" ] || [ -z "${LATEST}" ]; then
    fail "Point in time is not available for '${SOURCE}'"
  fi
  WANTED="$(to_epoch "${TIME}")" || fail "'${TIME}' is not a valid time"
  if [ "${WANTED}" -lt "$(to_epoch "${EARLIEST}")" ] || [ "${WANTED}" -gt "$(to_epoch "${LATEST}")" ]; then
    fail "${TIME} is outside the restorable window: ${EARLIEST} to ${LATEST}"
  fi
  BACKUP="point in time ${TIME}"
  RESTORE=(aws rds restore-db-instance-to-point-in-time
    --source-db-instance-identifier "${SOURCE}"
    --target-db-instance-identifier "${NAME}"
    --restore-time "${TIME}")
else
  SNAPSHOT_JSON="$(rds describe-db-snapshots --db-snapshot-identifier "${SNAPSHOT}")" \
    || fail "Could not read snapshot '${SNAPSHOT}'"
  [ "$(jq -r '.DBSnapshots[0].DBInstanceIdentifier' <<< "${SNAPSHOT_JSON}")" = "${SOURCE}" ] \
    || fail "Snapshot '${SNAPSHOT}' was not made from '${SOURCE}'"
  BACKUP="snapshot ${SNAPSHOT} ($(jq -r '.DBSnapshots[0].SnapshotCreateTime' <<< "${SNAPSHOT_JSON}"))"
  RESTORE=(aws rds restore-db-instance-from-db-snapshot
    --db-instance-identifier "${NAME}"
    --db-snapshot-identifier "${SNAPSHOT}")
fi

setting() {
  jq -r ".DBInstances[0] | $1" <<< "${SOURCE_JSON}"
}

RESTORE+=(--region "${REGION}"
  --db-instance-class "$(setting .DBInstanceClass)"
  --storage-type "$(setting .StorageType)"
  --db-subnet-group-name "$(setting .DBSubnetGroup.DBSubnetGroupName)"
  --db-parameter-group-name "$(setting '.DBParameterGroups[0].DBParameterGroupName')"
  --option-group-name "$(setting '.OptionGroupMemberships[0].OptionGroupName')")

RESTORE+=(--vpc-security-group-ids)
while IFS= read -r group; do
  RESTORE+=("${group}")
done < <(setting '.VpcSecurityGroups[].VpcSecurityGroupId')

if [ "$(setting .MultiAZ)" = "true" ]; then RESTORE+=(--multi-az); else RESTORE+=(--no-multi-az); fi
if [ "$(setting .PubliclyAccessible)" = "true" ]; then RESTORE+=(--publicly-accessible); else RESTORE+=(--no-publicly-accessible); fi
if [ "$(setting .CopyTagsToSnapshot)" = "true" ]; then RESTORE+=(--copy-tags-to-snapshot); else RESTORE+=(--no-copy-tags-to-snapshot); fi

if [ "${TEMPORARY}" = "true" ]; then
  RESTORE+=(--no-deletion-protection --backup-retention-period 0)
else
  if [ "$(setting .DeletionProtection)" = "true" ]; then RESTORE+=(--deletion-protection); else RESTORE+=(--no-deletion-protection); fi
  RESTORE+=(--backup-retention-period "$(setting .BackupRetentionPeriod)")
fi

# Tags that start with 'aws:' are reserved and can't be set by hand.
TAGS="$(setting '[.TagList[]? | select(.Key | startswith("aws:") | not)] | tojson')"
[ "${TAGS}" = "[]" ] || RESTORE+=(--tags "${TAGS}")

echo "Account:      ${ACCOUNT} (${REGION})"
echo "Source:       ${SOURCE}"
echo "Backup:       ${BACKUP}"
echo "New instance: ${NAME}$([ "${TEMPORARY}" = "true" ] && echo ' (temporary)')"
echo
echo "Settings of the source:"
settings "${SOURCE_JSON}" "${TEMPORARY}" | sed 's/^/  /'
echo
echo "Command:"
printf '%q ' "${RESTORE[@]}"
echo
echo

read -r -p "Type the name of the new instance to create it: " ANSWER || true
[ "${ANSWER:-}" = "${NAME}" ] || fail "Not confirmed, nothing was created"

"${RESTORE[@]}" > /dev/null
echo "Creating '${NAME}'. This continues in AWS, also if this session ends."

# The built-in waiter gives up after 30 minutes, which can be too short for a restore.
while true; do
  STATUS="$(rds describe-db-instances --db-instance-identifier "${NAME}" | jq -r '.DBInstances[0].DBInstanceStatus')"
  echo "$(date -u +%H:%M:%SZ)  ${STATUS}"
  case "${STATUS}" in
    available) break ;;
    failed|incompatible-*|storage-full|inaccessible-*) fail "'${NAME}' has status '${STATUS}', check it in the console" ;;
  esac
  sleep "${POLL_SECONDS:-30}"
done

NEW_JSON="$(rds describe-db-instances --db-instance-identifier "${NAME}")"
echo
echo "Endpoint: $(jq -r '.DBInstances[0].Endpoint.Address' <<< "${NEW_JSON}")"
echo
if DIFFERENCES="$(diff <(settings "${SOURCE_JSON}" "${TEMPORARY}") <(settings "${NEW_JSON}" "${TEMPORARY}"))"; then
  echo "All compared settings are the same as on '${SOURCE}'."
else
  echo "WARNING: these settings differ ('<' is ${SOURCE}, '>' is ${NAME}):"
  grep '^[<>]' <<< "${DIFFERENCES}"
fi
