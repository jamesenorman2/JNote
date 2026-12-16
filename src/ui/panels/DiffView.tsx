import { useMemo } from 'react';
import { lineDiff, withContext } from '../../ai/diff';

/** Before/after comparison. Black and white only: added lines are bold with "+", removed lines struck through with "−". */
export function DiffView({ before, after }: { before: string; after: string }) {
  const ops = useMemo(() => withContext(lineDiff(before, after)), [before, after]);
  return (
    <pre className="diff" aria-label="Changes">
      {ops.map((o, i) =>
        o.type === 'skip' ? (
          <div key={i} className="diff-skip">… {o.count} unchanged line{o.count === 1 ? '' : 's'} …</div>
        ) : (
          <div key={i} className={`diff-${o.type}`}>
            <span className="diff-mark">{o.type === 'add' ? '+' : o.type === 'del' ? '−' : ' '}</span>
            {o.text || ' '}
          </div>
        ),
      )}
    </pre>
  );
}
