"""entry eliminated: tournament_entries.eliminated (статус «Вылетел» в таблице Стандартного режима)

Revision ID: s8f2b6d0e5a7
Revises: r7e1a5c9d4f6
Create Date: 2026-11-21 00:00:00.000001

"""
from alembic import op
import sqlalchemy as sa


revision = 's8f2b6d0e5a7'
down_revision = 'r7e1a5c9d4f6'
branch_labels = None
depends_on = None


def upgrade():
    op.add_column('tournament_entries', sa.Column('eliminated', sa.Boolean(), nullable=False, server_default=sa.false()))
    op.alter_column('tournament_entries', 'eliminated', server_default=None)


def downgrade():
    op.drop_column('tournament_entries', 'eliminated')
