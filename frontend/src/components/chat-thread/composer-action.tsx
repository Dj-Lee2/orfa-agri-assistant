import { TooltipIconButton } from "@/components/tooltip-icon-button";
import { Button } from "@/components/ui/button";
import {
  AuiIf,
  ComposerPrimitive,
} from "@assistant-ui/react";
import {
  ArrowUpIcon,
  SquareIcon,
} from "lucide-react";
import { type FC } from "react";

export const ComposerAction: FC = () => {
  return (
    <div className="aui-composer-action-wrapper relative flex shrink-0 items-center justify-end">
      <AuiIf condition={(s) => !s.thread.isRunning}>
        {/* 빈 입력창 = 흐린 회색(disabled), 글자를 입력하면 사이트 강조색 겨자 + 남색 화살표(2026-11 형님 지시).
            흰 화살표는 겨자 위에서 대비 1.8:1이라 남색(8.5:1)을 쓴다. */}
        <ComposerPrimitive.Send render={
          <TooltipIconButton tooltip="전송" side="bottom" type="button" variant="default" size="icon"
            className="aui-composer-send size-9 min-h-9 min-w-9 rounded-[var(--orfa-radius-control)] bg-[var(--orfa-text)] p-0 text-white shadow-none ring-0 enabled:bg-[var(--orfa-mustard)] enabled:text-[var(--orfa-nav)] enabled:hover:bg-[color-mix(in_srgb,var(--orfa-mustard)_88%,black)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-white"
            aria-label="전송" />
        }>
          <ArrowUpIcon className="aui-composer-send-icon size-[18px] stroke-[2.5]" />
        </ComposerPrimitive.Send>
      </AuiIf>
      <AuiIf condition={(s) => s.thread.isRunning}>
        <ComposerPrimitive.Cancel render={
          <Button type="button" variant="default" size="icon"
            className="aui-composer-cancel size-9 min-h-9 min-w-9 rounded-[var(--orfa-radius-control)] bg-[var(--orfa-text)] p-0 text-white shadow-none hover:bg-[var(--orfa-ink)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-white"
            aria-label="답변 생성 중지" />
        }>
          <SquareIcon className="aui-composer-cancel-icon size-3.5 fill-current" />
        </ComposerPrimitive.Cancel>
      </AuiIf>
    </div>
  );
};
