import { useChatStore } from "@/stores/chatStore";
import { CheckIcon, CircleSlashIcon, Loader2Icon } from "lucide-react";
import type { FC } from "react";

const STATUS_TEXT = { running: "확인 중…", done: "완료", error: "확인 못 함" } as const;

// 실시간 조회(function calling) 진행 — SSE tool_status 이벤트(chat-runtime.ts)가 채우고,
// 답변 첫 토큰이 오면 비워진다. '답변을 생성 중...' 바로 아래(답변 자리)에 글줄로 보인다
// (2026-11 — 예전엔 입력창 위 칩이라 생성 문구와 화면 반대편에 떨어져 있었다).
// 확인 못 한 조회는 빨강으로 겁주지 않는다 — 답변이 그 사실을 따로 설명한다.
export const ToolActivityList: FC = () => {
  const toolActivity = useChatStore((state) => state.toolActivity);
  if (!toolActivity.length) return null;

  return (
    <ul className="orfa-tool-activity" aria-label="자료 확인 상황">
      {toolActivity.map((activity) => (
        <li
          key={`${activity.tool}-${activity.label}`}
          className="orfa-tool-activity-item"
          data-status={activity.status}
        >
          {activity.status === "running" && (
            <Loader2Icon className="size-4 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          )}
          {activity.status === "done" && <CheckIcon className="size-4 shrink-0" aria-hidden="true" />}
          {activity.status === "error" && <CircleSlashIcon className="size-4 shrink-0" aria-hidden="true" />}
          <span>
            {activity.label} <span className="orfa-tool-activity-state">{STATUS_TEXT[activity.status]}</span>
          </span>
        </li>
      ))}
    </ul>
  );
};
