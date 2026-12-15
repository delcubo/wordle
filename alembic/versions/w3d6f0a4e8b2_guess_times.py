"""Store server timestamps alongside accepted guesses."""

import sqlalchemy as sa
from alembic import op

revision = "w3d6f0a4e8b2"
down_revision = "v2c5e9f3d7a1"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("attempts", sa.Column("guess_times", sa.JSON(), nullable=True))
    for side in ("a", "b"):
        op.add_column("playoff_games", sa.Column(f"entry_{side}_guess_times", sa.JSON(), nullable=True))


def downgrade():
    for side in ("a", "b"):
        op.drop_column("playoff_games", f"entry_{side}_guess_times")
    op.drop_column("attempts", "guess_times")
