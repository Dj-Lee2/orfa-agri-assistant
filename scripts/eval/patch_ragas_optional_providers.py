"""RAGAS 0.4.3의 제거된 선택 VertexAI import를 optional 처리한다.

평가 venv의 ragas/llms/base.py만 수정한다. 사용하지 않는 Vertex provider 때문에
취약한 LangChain 0.3으로 내리는 것을 피하며 OpenAI 평가 경로는 바꾸지 않는다.
호환되는 provider가 없으면 실제 타입 목록에서 제외할 뿐 가짜 구현은 만들지 않는다.
"""
from __future__ import annotations

import sys
from importlib import metadata
from pathlib import Path


OLD_IMPORT = "from langchain_community.chat_models.vertexai import ChatVertexAI\nfrom langchain_community.llms import VertexAI"
NEW_IMPORT = '''# ORFA_OPTIONAL_VERTEXAI_COMPAT_V1
try:
    from langchain_community.chat_models.vertexai import ChatVertexAI
    from langchain_community.llms import VertexAI
except ImportError:
    _optional_vertexai_types = []
else:
    _optional_vertexai_types = [ChatVertexAI, VertexAI]'''


def main() -> None:
    distribution = metadata.distribution("ragas")
    if distribution.version != "0.4.3":
        raise RuntimeError("RAGAS 버전이 달라 optional provider patch 재검토가 필요합니다")
    target = Path(distribution.locate_file("ragas/llms/base.py"))
    if not target.resolve().is_relative_to(Path(sys.prefix).resolve()):
        raise RuntimeError("평가 venv 밖의 설치본은 수정하지 않습니다")
    source = target.read_text(encoding="utf-8")
    if "ORFA_OPTIONAL_VERTEXAI_COMPAT_V1" in source:
        print("RAGAS optional VertexAI patch already applied")
        return
    old_types = "    ChatVertexAI,\n    VertexAI,"
    if source.count(OLD_IMPORT) != 1 or source.count(old_types) != 1:
        raise RuntimeError("예상한 RAGAS 소스와 달라 patch하지 않습니다")
    patched = source.replace(OLD_IMPORT, NEW_IMPORT).replace(old_types, "    *_optional_vertexai_types,")
    compile(patched, str(target), "exec")
    target.write_text(patched, encoding="utf-8")
    print("RAGAS optional VertexAI patch applied; OpenAI evaluation unchanged")


if __name__ == "__main__":
    main()
