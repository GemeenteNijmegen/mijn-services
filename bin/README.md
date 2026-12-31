# Bin

This is were scripts live.


For example:
- [run migration](./django-migrate/) - Spins up a task and runs the `python src/manage.py migrate` command for the specified migration image (can be configured in the cdk configuration of this project)
- [restore the database](./database-restore/) - Creates a new RDS instance from a backup, with the settings of the current one. See [Database herstellen](../docs/Operations/database-herstellen.md)
