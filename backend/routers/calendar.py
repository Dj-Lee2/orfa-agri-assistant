"""작기 캘린더 API — docs/03 §6 · BRIEF(2단계 지역 반영) · 기온 자료 창(2026-10-04).

GET /api/calendar/crops[?normals=recent15|wmo30]
GET /api/calendar/schedule?crop={crop_key}&start=YYYY-MM-DD[&region={법정동코드}][&normals=recent15|wmo30][&mode=this_year][&logic=v2|v1][&cultivar=품종]

원칙:
- region 미지정 → 전국 대표 평년 곡선(status=normals_national). 기존 프론트와
  완전 하위호환(region 미전송 시 종전과 동일 응답).
- region 지정 → 해당 시군구 최근접 관측소 지점 곡선(status=normals_station).
  meta.weather.station·meta.region 채움. 잘못된/알 수 없는 코드는 400 —
  조용히 전국 곡선으로 폴백하지 않는다(반영된 줄 오독 방지).
- normals 미지정 → 설정(CALENDAR_NORMALS, 기본 recent15 = 최근 15년 이동 평년).
  지정 → 그 창으로 계산(wmo30 = 1991–2020 고정 평년, 대조용). 모르는 값·산출물 없는
  창은 400. meta.weather.window 에 실제 쓴 창, 설정 창의 산출물이 없어 wmo30 으로
  내려왔으면 meta.weather.window_fallback=true.
- mode=this_year(2026-10-04) → 심는 날~어제는 지점 실측(ASOS), 오늘~열흘은 그 시군구 단기·중기
  예보, 그 뒤는 평년을 이어 붙여 계산. meta.this_year 에 구간(어디까지 실측·예보인지)과 자료
  유무·이유, ● 항목마다 source(observed|forecast|normal). 자료가 없어도 400 이 아니라 평년으로
  계산하고 meta 에 '없음'을 적는다. mode 가 없거나 normal 이면 종전과 같다.
- logic(2026-10-04): v2(기본, CALENDAR_LOGIC) = 단일 사인법 + 벼 온도×일장 dvr 모형(parameters_v2.yaml),
  v1 = 팜두레 원본. 벼(v2)는 cultivar= 로 품종(rice_cultivars.json)을 고를 수 있고 없으면 생태형 평균.
  모르는 품종·로직은 400. meta.logic·meta.cultivar·meta.engine.gdd_method 에 실제 쓴 값.
- 산출 start 가 요청과 다르면 400 (§6-5 — base.py 무통보 덮어쓰기 경로 차단).
- 경고(warnings)는 호출하지 않는다.
- 킬스위치: CALENDAR_ENABLED=0 → 라우터 404(메뉴 숨김).
  CALENDAR_REGION_ENABLED=0 → region 파라미터 400, meta.region.enabled=false.
"""

from datetime import date

from fastapi import APIRouter, HTTPException, Request

from backend.calendar_engine import service
from backend.calendar_engine.engine import EngineRangeError
from backend.config import settings

router = APIRouter(prefix="/api/calendar", tags=["calendar"])


def _ensure_enabled() -> None:
    if not settings.calendar_enabled:
        raise HTTPException(status_code=404, detail="Not Found")


def _window_from(request: Request) -> str:
    try:
        return service.resolve_window(request.query_params.get("normals"))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None


def _logic_from(request: Request) -> str:
    try:
        return service.resolve_logic(request.query_params.get("logic"))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None


@router.get("/crops")
def calendar_crops(request: Request):
    _ensure_enabled()
    window = _window_from(request)
    logic = _logic_from(request)
    return {
        "status": "ok",
        "logic": logic,
        "crops": service.list_crops_payload(logic),
        "weather": service.weather_meta(window),
        # 프론트가 지역 선택 UI 노출 여부를 판단(킬스위치 + 산출물 존재)
        "region": {"enabled": service.region_feature_enabled(window)},
        # 고를 수 있는 기온 자료 창(산출물이 있는 것만)과 설정 기본값
        "normals": {
            "default": service.default_window(),
            "available": [w for w in service.NORMALS_WINDOWS if service.window_available(w)],
        },
        # 올해 모드 자료 현황(실측 수집 시각) — 화면이 전환 단추를 보일지 판단
        "this_year": service.this_year_status(),
    }


@router.get("/schedule")
def calendar_schedule(request: Request, crop: str = "", start: str = ""):
    _ensure_enabled()

    crop = (crop or "").strip()
    if crop not in service.CropModelByKey:
        raise HTTPException(status_code=400, detail="알 수 없는 작물입니다.")

    try:
        start_date = date.fromisoformat((start or "").strip())
    except ValueError:
        raise HTTPException(
            status_code=400, detail="심는 날은 YYYY-MM-DD 형식으로 넣어 주세요."
        ) from None

    window = _window_from(request)
    logic = _logic_from(request)
    mode = (request.query_params.get("mode") or "normal").strip() or "normal"
    if mode not in ("normal", "this_year"):
        raise HTTPException(status_code=400, detail="mode 는 normal 또는 this_year 중 하나여야 합니다.")
    cultivar = (request.query_params.get("cultivar") or "").strip() or None
    if cultivar and not (logic == "v2" and crop in service.rice_dvr.RICE_KEYS):
        raise HTTPException(status_code=400, detail="품종은 v2 로직의 벼에서만 고를 수 있습니다.")

    region = None
    stn_id = None
    if "region" in request.query_params:
        raw = (request.query_params.get("region") or "").strip()
        if raw:  # 빈 값은 '미선택'으로 간주(전국 곡선) — URL 왕복 안전
            if not service.region_feature_enabled(window):
                raise HTTPException(
                    status_code=400,
                    detail="지역 반영이 꺼져 있습니다. 지역 없이 다시 조회해 주세요.",
                )
            try:
                region = service.resolve_region(raw, window)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from None
            stn_id = region["stn_id"]

    try:
        payload = service.build_schedule_response(
            crop,
            start_date,
            stn_id=stn_id,
            region=region,
            window=window,
            this_year=(mode == "this_year"),
            logic=logic,
            cultivar=cultivar,
        )
        # §6-5 서버 가드: 엔진이 시작일을 덮어썼다면(end_doy 상한 역산 경로) 그대로
        # 반환하지 않는다 — "심는 날은 입력"이라는 원칙과 충돌하는 결과이기 때문.
        # 지점 곡선·창·로직에 따라 end_doy 가 달라지므로 같은 조건으로 재검한다.
        requested_doy = start_date.timetuple().tm_yday
        guard = service.compute_schedule(crop, requested_doy, stn_id, window, logic, cultivar)
    except ValueError as exc:  # 모르는 품종 등
        raise HTTPException(status_code=400, detail=str(exc)) from None
    except EngineRangeError as exc:  # 벼 dvr: 이 날짜·기온으로는 출수·수확에 못 닿음
        raise HTTPException(status_code=400, detail=f"{exc} 다른 날짜로 다시 조회해 주세요.") from None
    if guard["start_doy"] != requested_doy:
        raise HTTPException(
            status_code=400,
            detail="이 심는 날로는 재배기간이 계산 범위를 넘어 일정을 만들 수 없습니다. 다른 날짜로 다시 조회해 주세요.",
        )

    return payload
