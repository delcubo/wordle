"""Add a per-tournament setting for publishing player results."""

import sqlalchemy as sa
from alembic import op

revision = "u1b4d8e2c6f0"
down_revision = "t9a3c7e1f4b8"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "tournaments",
        sa.Column("player_results_enabled", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade():
    op.drop_column("tournaments", "player_results_enabled")
