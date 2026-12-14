"""심사 모델 래퍼 — DeepEval·RAGAS가 ORFA의 OpenAI 키·모델로 채점하게 한다.

기본 심사 모델은 settings.llm_model_advanced(gpt-6-sol). 환경변수 EVAL_JUDGE_MODEL 로 바꾼다.
gpt-6 계열은 temperature 커스텀을 거부하므로 temperature 를 보내지 않는다.
"""

from __future__ import annotations

import os
from typing import Any

from openai import AsyncOpenAI, OpenAI
from pydantic import BaseModel

from backend.config import settings


def judge_model_name() -> str:
    return os.environ.get("EVAL_JUDGE_MODEL") or settings.llm_model_advanced or settings.llm_model


def _sync_client() -> OpenAI:
    return OpenAI(api_key=settings.openai_api_key, timeout=180.0, max_retries=3)


def _async_client() -> AsyncOpenAI:
    return AsyncOpenAI(api_key=settings.openai_api_key, timeout=180.0, max_retries=3)


def structured_completion(schema: type[BaseModel], system: str, user: str, model: str | None = None) -> BaseModel:
    """pydantic 스키마로 구조화 응답 1건(데이터 빌더·보조 채점용)."""
    client = _sync_client()
    completion = client.beta.chat.completions.parse(
        model=model or judge_model_name(),
        messages=[{"role": "system", "content": system}, {"role": "user", "content": user}],
        response_format=schema,
    )
    parsed = completion.choices[0].message.parsed
    if parsed is None:
        raise RuntimeError("structured completion returned no parsed object")
    return parsed


# --------------------------------------------------------------------------- #
# DeepEval
# --------------------------------------------------------------------------- #
def make_deepeval_judge(model: str | None = None):
    """DeepEvalBaseLLM 구현 — generate(prompt, schema=None)."""
    from deepeval.models.base_model import DeepEvalBaseLLM

    class OrfaJudgeLLM(DeepEvalBaseLLM):
        def __init__(self, model_name: str):
            self._model_name = model_name
            self._client: OpenAI | None = None
            self._aclient: AsyncOpenAI | None = None
            super().__init__(model_name)

        def load_model(self, *args: Any, **kwargs: Any) -> OpenAI:
            if self._client is None:
                self._client = _sync_client()
            return self._client

        def get_model_name(self) -> str:
            return self._model_name

        def generate(self, prompt: str, schema: type[BaseModel] | None = None, *args: Any, **kwargs: Any):
            client = self.load_model()
            messages = [{"role": "user", "content": prompt}]
            if schema is not None:
                completion = client.beta.chat.completions.parse(
                    model=self._model_name, messages=messages, response_format=schema,
                )
                return completion.choices[0].message.parsed
            completion = client.chat.completions.create(model=self._model_name, messages=messages)
            return completion.choices[0].message.content or ""

        async def a_generate(self, prompt: str, schema: type[BaseModel] | None = None, *args: Any, **kwargs: Any):
            if self._aclient is None:
                self._aclient = _async_client()
            messages = [{"role": "user", "content": prompt}]
            if schema is not None:
                completion = await self._aclient.beta.chat.completions.parse(
                    model=self._model_name, messages=messages, response_format=schema,
                )
                return completion.choices[0].message.parsed
            completion = await self._aclient.chat.completions.create(model=self._model_name, messages=messages)
            return completion.choices[0].message.content or ""

    return OrfaJudgeLLM(model or judge_model_name())


# --------------------------------------------------------------------------- #
# RAGAS
# --------------------------------------------------------------------------- #
def make_ragas_judge(model: str | None = None):
    """RAGAS BaseRagasLLM 구현 — OpenAI 클라이언트 직접 호출(temperature 인자는 무시).

    ragas 0.4의 전통 지표(Faithfulness 등)는 generate_text/agenerate_text가 LLMResult를 돌려주면 된다.
    """
    from langchain_core.outputs import Generation, LLMResult
    from ragas.llms.base import BaseRagasLLM
    from ragas.run_config import RunConfig

    model_name = model or judge_model_name()

    class OrfaRagasLLM(BaseRagasLLM):
        def __init__(self) -> None:
            try:
                super().__init__(run_config=RunConfig())
            except TypeError:
                super().__init__()
            self._client = _sync_client()
            self._aclient = _async_client()

        def _messages(self, prompt: Any) -> list[dict]:
            if hasattr(prompt, "to_string"):
                text = prompt.to_string()
            else:
                text = getattr(prompt, "text", None) or str(prompt)
            return [{"role": "user", "content": text}]

        def generate_text(self, prompt: Any, n: int = 1, temperature: float | None = None, stop: list[str] | None = None, callbacks: Any = None) -> LLMResult:
            generations = []
            for _ in range(max(1, n)):
                completion = self._client.chat.completions.create(model=model_name, messages=self._messages(prompt))
                generations.append(Generation(text=completion.choices[0].message.content or ""))
            return LLMResult(generations=[generations])

        async def agenerate_text(self, prompt: Any, n: int = 1, temperature: float | None = None, stop: list[str] | None = None, callbacks: Any = None) -> LLMResult:
            generations = []
            for _ in range(max(1, n)):
                completion = await self._aclient.chat.completions.create(model=model_name, messages=self._messages(prompt))
                generations.append(Generation(text=completion.choices[0].message.content or ""))
            return LLMResult(generations=[generations])

        def is_finished(self, response: LLMResult) -> bool:
            return True

    return OrfaRagasLLM()
