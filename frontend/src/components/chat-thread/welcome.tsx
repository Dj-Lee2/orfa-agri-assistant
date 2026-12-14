import { type FC } from "react";

export const ThreadWelcome: FC = () => {
  return (
    <div className="aui-thread-welcome-root flex w-full flex-col items-center justify-center text-center">
      <h1 className="orfa-chat-welcome-title font-heading text-[1.625rem] font-semibold leading-[1.32] tracking-normal text-[var(--orfa-ink)] md:text-[1.75rem]">
        유기농 재배 고민, 문헌과 데이터로 답합니다
      </h1>
    </div>
  );
};

// 모바일: 입력창 위 빈 공간에 인사말(가운데 정렬 — 2026-11 형님 지시, 예전엔 왼쪽).
// 데스크톱 타이틀(.orfa-chat-welcome-title)은 모바일에서 CSS로 숨겨져 있어 여기서 따로 그린다.
export const MobileWelcomeHero: FC = () => {
  return (
    // 정중앙이 아니라 화면 상단 1/3 구역에 얹히게 — 제미나이 홈 구도(인사말이 화면 ~22% 지점).
    <div className="flex w-full flex-1 flex-col justify-start gap-7 pt-[calc(12dvh-10px)] md:hidden">
      <h1 className="text-center font-heading text-[1.5625rem] font-semibold leading-[1.36] tracking-normal text-[var(--orfa-ink)]">
        유기농 재배 고민,
        <br />
        문헌과 데이터로 답합니다
      </h1>
    </div>
  );
};
