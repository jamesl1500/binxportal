import asyncio
from logging.config import fileConfig

from sqlalchemy import pool
from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine

from alembic import context
from binx_api.core import stripe_events as stripe_events_models  # noqa: F401
from binx_api.core.config import get_settings
from binx_api.core.database import Base
from binx_api.modules.activity import models as activity_models  # noqa: F401
from binx_api.modules.admin import models as admin_models  # noqa: F401
from binx_api.modules.agencies import models as agencies_models  # noqa: F401
from binx_api.modules.ai import models as ai_models  # noqa: F401
from binx_api.modules.auth import models as auth_models  # noqa: F401
from binx_api.modules.billing import models as billing_models  # noqa: F401
from binx_api.modules.boards import models as boards_models  # noqa: F401
from binx_api.modules.client_access import models as client_access_models  # noqa: F401
from binx_api.modules.client_portal import models as client_portal_models  # noqa: F401
from binx_api.modules.contracts import models as contracts_models  # noqa: F401
from binx_api.modules.errors import models as errors_models  # noqa: F401
from binx_api.modules.feedback import models as feedback_models  # noqa: F401
from binx_api.modules.funnel import models as funnel_models  # noqa: F401
from binx_api.modules.invoicing import models as invoicing_models  # noqa: F401
from binx_api.modules.kickoffs import models as kickoffs_models  # noqa: F401
from binx_api.modules.lead_portal import models as lead_portal_models  # noqa: F401
from binx_api.modules.leads import models as leads_models  # noqa: F401
from binx_api.modules.meetings import models as meetings_models  # noqa: F401
from binx_api.modules.messaging import models as messaging_models  # noqa: F401
from binx_api.modules.notifications import models as notifications_models  # noqa: F401
from binx_api.modules.project_files import models as project_files_models  # noqa: F401
from binx_api.modules.projects import models as projects_models  # noqa: F401
from binx_api.modules.proposals import models as proposals_models  # noqa: F401
from binx_api.modules.services import models as services_models  # noqa: F401
from binx_api.modules.time_tracking import models as time_tracking_models  # noqa: F401
from binx_api.modules.timeline import models as timeline_models  # noqa: F401
from binx_api.modules.users import models as users_models  # noqa: F401

# this is the Alembic Config object, which provides
# access to the values within the .ini file in use.
config = context.config
# set_main_option goes through configparser interpolation, so a literal `%`
# must be doubled — the URL-escaped RDS password (core/config.py's
# _assemble_database_url) is full of them. get_main_option undoes it.
config.set_main_option("sqlalchemy.url", get_settings().database_url.replace("%", "%%"))

# Interpret the config file for Python logging.
# This line sets up loggers basically.
if config.config_file_name is not None:
    fileConfig(config.config_file_name)

# add your model's MetaData object here
# for 'autogenerate' support
target_metadata = Base.metadata

# other values from the config, defined by the needs of env.py,
# can be acquired:
# my_important_option = config.get_main_option("my_important_option")
# ... etc.


def run_migrations_offline() -> None:
    """Run migrations in 'offline' mode.

    This configures the context with just a URL
    and not an Engine, though an Engine is acceptable
    here as well.  By skipping the Engine creation
    we don't even need a DBAPI to be available.

    Calls to context.execute() here emit the given string to the
    script output.

    """
    url = config.get_main_option("sqlalchemy.url")
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )

    with context.begin_transaction():
        context.run_migrations()


def do_run_migrations(connection) -> None:
    context.configure(connection=connection, target_metadata=target_metadata)

    with context.begin_transaction():
        context.run_migrations()


async def run_async_migrations() -> None:
    connectable: AsyncEngine = create_async_engine(
        config.get_main_option("sqlalchemy.url"),
        poolclass=pool.NullPool,
    )

    async with connectable.connect() as connection:
        await connection.run_sync(do_run_migrations)

    await connectable.dispose()


def run_migrations_online() -> None:
    """Run migrations in 'online' mode.

    In this scenario we need to create an Engine
    and associate a connection with the context.

    """
    asyncio.run(run_async_migrations())


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
