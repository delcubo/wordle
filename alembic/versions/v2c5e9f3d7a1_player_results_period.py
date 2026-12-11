"""Choose the standings period shown to players."""

import sqlalchemy as sa
from alembic import op

revision = "v2c5e9f3d7a1"
down_revision = "u1b4d8e2c6f0"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "tournaments",
        sa.Column("player_results_period", sa.String(20), nullable=False, server_default="current"),
    )


def downgrade():
    op.drop_column("tournaments", "player_results_period")
