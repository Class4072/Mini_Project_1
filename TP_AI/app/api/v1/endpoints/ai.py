from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.logger import app_logger
from app.api.deps import get_db
from app.core.route_planner import route_planner
from app.core.llm_client import llm_client
from app.services.ai_schedule_service import ai_schedule_service
from app.schemas.ai import (
    AIScheduleRequest,
    AIScheduleResponse,
    AIRescheduleRequest,
    AIRescheduleResponse,
    AIAlternativesRequest,
    AIAlternativesResponse,
    AIOptimizeRequest,
    AIOptimizeResponse,
    AIOptimizePlaceOutput,
    AIRewriteReasonsRequest,
    AIRewriteReasonsResponse,
)

router = APIRouter()


@router.post(
    "/schedule",
    response_model=AIScheduleResponse,
    status_code=status.HTTP_200_OK,
    summary="신규 맞춤형 여행 일정 생성 (AI.md 7.1)",
    description=(
        "백엔드로부터 여행 조건(지역, 날짜, 테마 등)과 당일 기상 예보 데이터를 전달받아, "
        "RAG(Vector DB) 시맨틱 검색 ➡️ 지리적 위경도 동선 최적화 ➡️ LLM 일정 빌드 3단계를 거쳐 "
        "환각 없는 완성형 여행 일정 JSON을 생성합니다."
    ),
)
async def generate_schedule(
    req: AIScheduleRequest,
    db: AsyncSession = Depends(get_db),
):
    try:
        return await ai_schedule_service.generate_schedule(db, req)
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e),
        )
    except Exception as e:
        app_logger.exception(f"❌ [일정 생성 시스템 오류] {e}")
        error_detail = (
            f"일정 생성 중 시스템 오류가 발생했습니다: {str(e)}"
            if settings.DEBUG
            else "일정 생성 처리 중 시스템 오류가 발생했습니다. 잠시 후 다시 시도해 주세요."
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=error_detail,
        )


@router.post(
    "/alternatives",
    response_model=AIAlternativesResponse,
    status_code=status.HTTP_200_OK,
    summary="일정 편집 장소 대체 추천 (이슈 #39)",
    description=(
        "일정 편집 [대체] 화면에서 기존 일정 중복을 제외하고, 당일 날씨(우천 시 실내 우선)·"
        "여행 테마·운영시간·거리를 반영한 대체 장소 후보 목록을 반환합니다."
    ),
)
async def find_alternatives(
    req: AIAlternativesRequest,
    db: AsyncSession = Depends(get_db),
):
    try:
        return await ai_schedule_service.find_alternatives(db, req)
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e),
        )
    except Exception as e:
        app_logger.exception(f"❌ [대체 장소 추천 시스템 오류] {e}")
        error_detail = (
            f"대체 장소 추천 중 시스템 오류가 발생했습니다: {str(e)}"
            if settings.DEBUG
            else "대체 장소 추천 처리 중 시스템 오류가 발생했습니다. 잠시 후 다시 시도해 주세요."
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=error_detail,
        )


@router.post(
    "/reschedule",
    response_model=AIRescheduleResponse,
    status_code=status.HTTP_200_OK,
    summary="기상 악화 대응 실시간 대체 일정 재추천 (AI.md 7.2)",
    description=(
        "여행 중 갑작스러운 기상 악화(우천/폭설 등) 발생 시, 현재 사용자의 위경도 좌표 기준 "
        "반경 내 실내 안전 명소를 즉각 추출하여 대체 동선을 재산출합니다."
    ),
)
async def reschedule(
    req: AIRescheduleRequest,
    db: AsyncSession = Depends(get_db),
):
    try:
        return await ai_schedule_service.reschedule(db, req)
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e),
        )
    except Exception as e:
        app_logger.exception(f"❌ [대체 일정 재추천 시스템 오류] {e}")
        error_detail = (
            f"대체 일정 재추천 중 시스템 오류가 발생했습니다: {str(e)}"
            if settings.DEBUG
            else "대체 일정 재추천 처리 중 시스템 오류가 발생했습니다. 잠시 후 다시 시도해 주세요."
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=error_detail,
        )


@router.post(
    "/optimize",
    response_model=AIOptimizeResponse,
    status_code=status.HTTP_200_OK,
    summary="하루 일정 동선 최적화 (이슈 #42)",
    description=(
        "하루 방문 장소 목록을 받아 이동 시간과 거리가 가장 짧은 순서를 제안합니다. "
        "저장하지 않고 최적화 전후 이동 시간·거리 및 한 문장 제안(suggestion)을 반환합니다."
    ),
)
async def optimize_day_schedule(req: AIOptimizeRequest):
    result = route_planner.optimize_day_route(
        places=req.places,
        transport=req.transport,
        pin_first=req.pinFirst,
    )
    return AIOptimizeResponse(
        places=[
            AIOptimizePlaceOutput(
                step=idx,
                placeId=p.placeId,
                placeName=p.placeName,
            )
            for idx, p in enumerate(result["places"], start=1)
        ],
        beforeTotalMoveMinutes=result["before_min"],
        beforeTotalDistanceMeters=result["before_m"],
        afterTotalMoveMinutes=result["after_min"],
        afterTotalDistanceMeters=result["after_m"],
        suggestion=result["suggestion"],
    )


@router.post(
    "/reasons",
    response_model=AIRewriteReasonsResponse,
    status_code=status.HTTP_200_OK,
    summary="여행 정보 편집 시 추천 이유 재생성 (이슈 #43)",
    description=(
        "인원·동행·이동수단만 변경된 경우 기존 장소와 방문 순서는 그대로 유지하고, "
        "각 장소의 추천 이유(reason)와 일자별 동선 설명(routeDescription)만 다시 생성합니다."
    ),
)
async def rewrite_reasons(req: AIRewriteReasonsRequest):
    try:
        return await llm_client.rewrite_reasons(req)
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e),
        )
    except Exception as e:
        app_logger.exception(f"❌ [추천 이유 재생성 시스템 오류] {e}")
        error_detail = (
            f"추천 이유 재생성 중 시스템 오류가 발생했습니다: {str(e)}"
            if settings.DEBUG
            else "추천 이유 재생성 처리 중 시스템 오류가 발생했습니다. 잠시 후 다시 시도해 주세요."
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=error_detail,
        )


@router.post(
    "/alternatives",
    response_model=AIAlternativesResponse,
    status_code=status.HTTP_200_OK,
    summary="일정 편집 장소 대체 추천 (이슈 #39)",
    description=(
        "일정 편집 [대체] 화면에서 기존 일정 중복을 제외하고, 당일 날씨(우천 시 실내 우선)·"
        "여행 테마·운영시간·거리를 반영한 대체 장소 후보 목록을 반환합니다."
    ),
)
async def find_alternatives(
    req: AIAlternativesRequest,
    db: AsyncSession = Depends(get_db),
):
    try:
        return await ai_schedule_service.find_alternatives(db, req)
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e),
        )
    except Exception as e:
        app_logger.exception(f"❌ [대체 장소 추천 시스템 오류] {e}")
        error_detail = (
            f"대체 장소 추천 중 시스템 오류가 발생했습니다: {str(e)}"
            if settings.DEBUG
            else "대체 장소 추천 처리 중 시스템 오류가 발생했습니다. 잠시 후 다시 시도해 주세요."
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=error_detail,
        )

