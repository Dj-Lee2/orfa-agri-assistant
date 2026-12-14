# scripts/ 용도 지도

## 데이터 구축 (필요 시 재실행)
| 스크립트 | 용도 |
|---|---|
| `build_weather_grid.py` | 기상청 단기예보 격자·위경도 xlsx → 계층형 `weather_grid.json` |
| `build_weather_legal_grid.py` | 행안부 최신/기상청 기준일 KIKmix와 `weather_grid.json`을 결합 → 전국 법정동·리 조회 index. 한 법정동의 복수 기상 격자를 모두 보존 |
| `build_legal_address_data.py` | 행안부 현행 `KIKcd_B` → 주소 선택기 법정동 목록·provenance |
| `build_soil_code_aliases.py` | 현행 통합 시도 법정동코드 → 흙토람 legacy `STDG_CD` 내부 호환 alias. 유일한 후보만 채택 |
| `update_calendar_station_bindings.py` | 기상자료개방포털 공식 ASOS 좌표 → 작기 시군구 최근접 관측소 재결합 |
| `add_pest_materials_to_snapshot.py` | 농관원 유기농업자재현황 CSV의 병해충 계열(충해·병해충·병해관리용)을 `backend/data/organic_materials_snapshot.json`에 usage_type="pest"로 추가 (2026-07-22 P1-④). 재실행 시 pest 행만 CSV 기준으로 재생성. 사용: `.venv/bin/python scripts/add_pest_materials_to_snapshot.py <CSV경로> --reference-date 2026-06-16` |
| `fetch_dong_data.py` | 전국 읍면동 데이터 수집 |
| `upload_pdfs.py` | PDF를 로컬 서빙 폴더(`ORFA_PDF_DIR`)에 설치 |
| `rag_v3/` | RAG v3 재구축 파이프라인 (extract/chunk/embed_cache 등, 2026-07-10~11) |

### 기상 지역 index 갱신

공식 원천의 기준일을 맞춰 아래 순서로 실행한다. 예시는 2026년 7월판이다.

```bash
.venv/bin/python scripts/build_weather_grid.py /tmp/kma-grid-2607.xlsx \
  --effective-date 2026-07-01 \
  --source-url https://www.data.go.kr/data/15084084/openapi.do

.venv/bin/python scripts/build_weather_legal_grid.py \
  --current-kikmix /tmp/KIKmix.20260720.xlsx \
  --baseline-kikmix /tmp/KIKmix.20260701.xlsx

git show <기존_커밋>:'backend/api/data/법정동코드.txt' \
  > /tmp/orfa-legacy-legal-codes.txt
.venv/bin/python scripts/build_soil_code_aliases.py \
  --current backend/api/data/법정동코드.txt \
  --legacy /tmp/orfa-legacy-legal-codes.txt \
  --output backend/api/data/soil_stdg_aliases.json \
  --legacy-revision <기존_커밋>
```

- 최신 법정주소 원천은 행정안전부 `KIKmix`, 예보 격자는 기상청 공식 격자 파일을 사용한다.
- 복수 격자에 걸친 법정동은 임의의 첫 격자를 고르지 않는다. 생성 JSON에 후보를 모두 보존하고 화면에서 실제 농장과 가까운 행정동을 선택받는다.
- 생성 후 전체 테스트와 JSON 결정적 재생성 비교를 통과한 뒤 배포한다.

## 점검
| 스크립트 | 용도 |
|---|---|
