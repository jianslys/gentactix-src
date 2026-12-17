// GenTactix V2 frontend · F1.Z2 统一纯纸册子翻页卡（零滚动条 · 折角/滚轮翻页 + 右键退回目录/归架）

import React, { useEffect, useState } from 'react';
import type { F1ReferenceDoc } from '../store/woodShutterStore';
import { PaperPageCurls, usePaperPagination } from './usePaperPagination';

export interface FieldZ2BookletCardProps {
  doc: F1ReferenceDoc;
  cardRef: (el: HTMLElement | null) => void;
  onBeginDrag: (e: React.PointerEvent) => void;
  onToggleFolded: (refId: string) => void;
  onReturnToZ1: (refId: string) => void;
  onCycleDecreeRule?: (ruleId: string) => void;
}

const ITEMS_PER_PAGE = 2;

function getBookletTotalPages(doc: F1ReferenceDoc): number {
  const count =
    doc.kind === 'decree'
      ? doc.decreeRules?.length ?? 0
      : doc.kind === 'orbat'
        ? doc.orbatEntries?.length ?? 0
        : doc.clauses?.length ?? 0;
  return 1 + Math.max(1, Math.ceil(count / ITEMS_PER_PAGE));
}

export const FieldZ2BookletCard: React.FC<FieldZ2BookletCardProps> = ({
  doc,
  cardRef,
  onBeginDrag,
  onToggleFolded,
  onReturnToZ1,
  onCycleDecreeRule,
}) => {
  const totalPages = getBookletTotalPages(doc);
  const [page, setPage] = useState<number>(1);

  useEffect(() => {
    setPage((p) => Math.max(1, Math.min(totalPages, p)));
  }, [totalPages]);

  const { goPrev, goNext, handleWheel, handleContextMenu } = usePaperPagination({
    page,
    totalPages,
    setPage,
    onBackLevel: () => {
      if (!doc.folded && page > 1) {
        setPage(1);
      } else {
        onReturnToZ1(doc.id);
      }
    },
  });

  const sliceStart = (page - 2) * ITEMS_PER_PAGE;
  const sliceEnd = sliceStart + ITEMS_PER_PAGE;

  return (
    <article
      ref={cardRef}
      className={`placeholder-white-box f1-bench-card kind-ref f1-bench-booklet ${doc.folded ? 'folded' : 'expanded'}`}
      data-testid={`f1-bench-item-${doc.id}`}
      data-booklet-uniform="pure-paper"
      data-folded={String(doc.folded)}
      data-page={String(page)}
      data-total-pages={String(totalPages)}
      data-ui-id={`${doc.uiId}.BENCH`}
      style={{ left: `${doc.benchPos.x}px`, top: `${doc.benchPos.y}px`, zIndex: doc.benchZ }}
      onPointerDown={onBeginDrag}
      onWheel={!doc.folded ? handleWheel : undefined}
      onContextMenu={handleContextMenu}
      title={
        doc.folded
          ? '双击展开翻阅 · 右键直接归架 Z1 · 拖至 Z1 归架'
          : '滚轮或折角翻页 · 双击封头合起 · 右键退回第1页或归架 Z1'
      }
    >
      <header
        className="f1-bench-card-hdr"
        data-testid={`f1-bench-hdr-${doc.id}`}
        onDoubleClick={(e) => {
          e.stopPropagation();
          onToggleFolded(doc.id);
        }}
      >
        <span className="f1-z1-badge">{doc.shortTag}</span>
        <strong className="f1-bench-title">{doc.title}</strong>
        {doc.decreeRevision !== undefined && (
          <span className="f1-booklet-rev">第{doc.decreeRevision}号</span>
        )}
        {!doc.folded && (
          <span className="f1-booklet-page-num" data-testid={`f1-booklet-page-num-${doc.id}`}>
            P{page}/{totalPages}
          </span>
        )}
      </header>

      {!doc.folded && (
        <div
          className="f1-bench-card-body f1-booklet-body"
          data-testid={`f1-booklet-page-${doc.id}-${page}`}
        >
          {page === 1 && (
            <div className="f1-booklet-cover">
              <div className="f1-booklet-cover-sub">{doc.subtitle}</div>
              <div className="f1-booklet-index-label">目录索引（点击条目直达内页 · 滚轮/折角逐页翻阅）</div>

              {doc.kind === 'decree' && doc.decreeRules && (
                <div className="f1-booklet-index-list">
                  {doc.decreeRules.map((r, i) => (
                    <button
                      key={r.id}
                      type="button"
                      className="f1-booklet-index-btn"
                      data-testid={`f1-decree-index-${r.id}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setPage(2 + Math.floor(i / ITEMS_PER_PAGE));
                      }}
                    >
                      <span className={`f1-rule-pill status-${r.status}`}>
                        {r.status === 'allowed' ? '允' : r.status === 'restricted' ? '限' : '禁'}
                      </span>
                      <span className="f1-index-name">{r.label}</span>
                      <span className="f1-index-pg">P{2 + Math.floor(i / ITEMS_PER_PAGE)}</span>
                    </button>
                  ))}
                </div>
              )}

              {doc.kind === 'orbat' && doc.orbatEntries && (
                <div className="f1-booklet-index-list">
                  {doc.orbatEntries.map((u, i) => (
                    <button
                      key={u.id}
                      type="button"
                      className="f1-booklet-index-btn"
                      data-testid={`f1-orbat-index-${u.id}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setPage(2 + Math.floor(i / ITEMS_PER_PAGE));
                      }}
                    >
                      <span className="f1-index-callsign">{u.callsign}</span>
                      <span className="f1-index-name">{u.unitName}</span>
                      <span className="f1-index-pg">P{2 + Math.floor(i / ITEMS_PER_PAGE)}</span>
                    </button>
                  ))}
                </div>
              )}

              {doc.clauses && (
                <div className="f1-booklet-index-list">
                  {doc.clauses.map((c, i) => (
                    <button
                      key={i}
                      type="button"
                      className="f1-booklet-index-btn"
                      data-testid={`f1-clause-index-${doc.id}-${i}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setPage(2 + Math.floor(i / ITEMS_PER_PAGE));
                      }}
                    >
                      <span className="f1-index-callsign">0{i + 1}</span>
                      <span className="f1-index-name">{c}</span>
                      <span className="f1-index-pg">P{2 + Math.floor(i / ITEMS_PER_PAGE)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {page > 1 && doc.kind === 'decree' && doc.decreeRules && (
            <ul className="f1-booklet-entry-list">
              {doc.decreeRules.slice(sliceStart, sliceEnd).map((r) => (
                <li key={r.id} className={`f1-booklet-card status-${r.status}`}>
                  <div className="f1-booklet-card-top">
                    <button
                      type="button"
                      className={`f1-rule-pill status-${r.status}`}
                      data-testid={`f1-decree-toggle-${r.id}`}
                      title="点击切换该战地法令执行档位并同步引擎规则"
                      onClick={(e) => {
                        e.stopPropagation();
                        onCycleDecreeRule?.(r.id);
                      }}
                    >
                      {r.status === 'allowed' ? '允许' : r.status === 'restricted' ? '限制' : '禁止'}
                    </button>
                    <strong>{r.label}</strong>
                  </div>
                  <p className="f1-booklet-card-detail">{r.detail}</p>
                </li>
              ))}
            </ul>
          )}

          {page > 1 && doc.kind === 'orbat' && doc.orbatEntries && (
            <div className="f1-booklet-entry-list">
              {doc.orbatEntries.slice(sliceStart, sliceEnd).map((u) => (
                <div key={u.id} className="f1-booklet-card">
                  <div className="f1-booklet-card-top">
                    <strong>{u.unitName}</strong>
                    <span className="f1-z1-badge">{u.callsign}</span>
                  </div>
                  <div className="f1-booklet-card-meta">
                    <span>隶属：{u.parentOrg}</span>
                    <span>编制：{u.strengthText}</span>
                  </div>
                  <p className="f1-booklet-card-detail">核查注记：{u.note}</p>
                </div>
              ))}
            </div>
          )}

          {page > 1 && doc.clauses && (
            <div className="f1-booklet-entry-list">
              {doc.clauses.slice(sliceStart, sliceEnd).map((c, idx) => (
                <div key={idx} className="f1-booklet-card">
                  <div className="f1-booklet-card-top">
                    <strong>第 {sliceStart + idx + 1} 款</strong>
                  </div>
                  <p className="f1-booklet-card-detail">{c}</p>
                </div>
              ))}
            </div>
          )}

          <div className="f1-booklet-foot-tip">
            {page > 1 ? '右键退回目录 · 拖入 Z1 归架' : '双击封头折叠 · 右键归架 Z1'}
          </div>
        </div>
      )}

      {!doc.folded && (
        <PaperPageCurls
          page={page}
          totalPages={totalPages}
          onPrev={goPrev}
          onNext={goNext}
          prevTestId={`f1-booklet-prev-${doc.id}`}
          nextTestId={`f1-booklet-next-${doc.id}`}
        />
      )}
    </article>
  );
};
