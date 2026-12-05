from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from achievements.service import get_user_achievements
from db import get_session
from jwks import get_required_user_id

router = APIRouter(prefix="/api/db", tags=["achievements"])


class AchievementItemOut(BaseModel):
    id: int
    code: str
    title: str
    description: str
    icon_url: str
    is_unlocked: bool


@router.get("/achievements", response_model=list[AchievementItemOut])
async def list_user_achievements(
    user_id: str = Depends(get_required_user_id),
    session: AsyncSession = Depends(get_session),
) -> list[dict[str, Any]]:
    return await get_user_achievements(session=session, user_id=user_id)