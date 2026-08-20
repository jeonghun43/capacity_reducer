import { useState } from 'react';
import { ko } from '../i18n/ko';

/**
 * 알려진 한계 안내 (T053, plan 12절).
 *
 * 숨기지 않는다. 이 도구의 가치는 사용자가 숫자를 믿고 결정하는 데 있는데,
 * 틀릴 수 있는 지점을 감추면 한 번 어긋났을 때 도구 전체를 못 믿게 된다.
 * 기본은 접어두고, 숫자가 이상해 보일 때 펼쳐볼 수 있게 한다.
 */
export function LimitationsNote(): React.JSX.Element {
  const [open, setOpen] = useState(false);

  const items = [
    ko.limitations.hardlink,
    ko.limitations.sparse,
    ko.limitations.permission,
    ko.limitations.cloud,
    ko.limitations.snapshot,
  ];

  return (
    <div className="limits">
      <button type="button" className="limits__toggle" onClick={() => setOpen((v) => !v)}>
        {open ? '▾' : '▸'} {ko.limitations.title}
      </button>
      {open && (
        <ul className="limits__list">
          {items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
