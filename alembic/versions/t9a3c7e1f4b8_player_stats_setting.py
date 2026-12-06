"""player stats setting: app_settings.player_stats_enabled (блок «Моя статистика» у игроков)

Revision ID: t9a3c7e1f4b8
Revises: s8f2b6d0e5a7
Create Date: 2026-12-06 00:00:00.000001

"""
from alembic import op
import sqlalchemy as sa


revision = 't9a3c7e1f4b8'
down_revision = 's8f2b6d0e5a7'
branch_labels = None
depends_on = None


def upgrade():
    op.add_column('app_settings', sa.Column('player_stats_enabled', sa.Boolean(), nullable=False, server_default=sa.true()))


def downgrade():
    op.drop_column('app_settings', 'player_stats_enabled')
