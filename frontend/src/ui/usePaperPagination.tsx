// GenTactix V2 frontend · O1 夹板与 F1.Z2 册子共用零滚动条翻页手势（折角点击 + 滚轮翻页 + 右键返回上级/目录）

import React, { useCallback, useRef } from 'react';
import { UiTag } from './UiTag';

export interface UsePaperPaginationParams {
  page: number;
  totalPages: number;
  setPage: React.Dispatch<React.SetStateAction<number>>;
  onBackLevel?: () => void;
  wheelThrottleMs?: number;
}

export function usePaperPagination({
  page,
  totalPages,
  setPage,
  onBackLevel,
  wheelThrottleMs = 120,
}: UsePaperPaginationParams) {
  const lastWheelTsRef = useRef<number>(0);

  const goPrev = useCallback(() => {
    setPage((p) => Math.max(1, p - 1));
  }, [setPage]);

  const goNext = useCallback(() => {
    setPage((p) => Math.min(totalPages, p + 1));
  }, [setPage, totalPages]);

  const handleWheel = useCallback(
    (e: React.WheelEvent) => {
      if (e.ctrlKey) return;
      e.stopPropagation();
      const dy = e.deltaY;
      if (dy === 0) return;
      const now = Date.now();
      if (wheelThrottleMs > 0 && now - lastWheelTsRef.current < wheelThrottleMs) return;
      lastWheelTsRef.current = now;
      if (dy > 0) {
        setPage((p) => Math.min(totalPages, p + 1));
      } else {
        setPage((p) => Math.max(1, p - 1));
      }
    },
    [setPage, totalPages, wheelThrottleMs],
  );

  const handleContextMenu = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      onBackLevel?.();
    },
    [onBackLevel],
  );

  return {
    page,
    goPrev,
    goNext,
    handleWheel,
    handleContextMenu,
  };
}

export interface PaperPageCurlsProps {
  page: number;
  totalPages: number;
  onPrev: () => void;
  onNext: () => void;
  prevTestId?: string;
  nextTestId?: string;
  prevUiId?: string;
  nextUiId?: string;
}

export const PaperPageCurls: React.FC<PaperPageCurlsProps> = ({
  page,
  totalPages,
  onPrev,
  onNext,
  prevTestId = 'btn-page-prev',
  nextTestId = 'btn-page-next',
  prevUiId,
  nextUiId,
}) => (
  <>
    {page > 1 && (
      <button
        type="button"
        className="sheet-page-curl curl-prev"
        data-testid={prevTestId}
        data-ui-id={prevUiId}
        title="翻回上一页（或向上滚轮）"
        onClick={(e) => {
          e.stopPropagation();
          onPrev();
        }}
      >
        <span className="curl-label">
          {prevUiId && <UiTag id={prevUiId} />}◂ {page}/{totalPages}
        </span>
      </button>
    )}
    {page < totalPages && (
      <button
        type="button"
        className="sheet-page-curl curl-next"
        data-testid={nextTestId}
        data-ui-id={nextUiId}
        title="翻至下一页（或向下滚轮）"
        onClick={(e) => {
          e.stopPropagation();
          onNext();
        }}
      >
        <span className="curl-label">
          {nextUiId && <UiTag id={nextUiId} />}
          {page}/{totalPages} ▸
        </span>
      </button>
    )}
  </>
);
