'use client';

/**
 * Flex Message の JSON の入力欄。入力のたびに確かめて、すぐ下に結果を出す:
 * 書き間違い = 何行目のどのあたりか + その行 + 直し方 / LINE の決まりに合わない所 = 場所つきの一覧 / 問題なし = カードの枚数と大きさ
 */
import { useMemo, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { checkFlexJsonText, describeFlexSpecIssue } from '@/lib/flex-json-check';
import { LINE_FLEX_MAX_JSON_BYTES } from '@/lib/line-flex-templates';

const ISSUES_SHOWN = 6;

interface Props {
  value: string;
  onChange: (text: string) => void;
  rows?: number;
  /** 入力が空のときに出す案内 */
  emptyHint?: string;
  /** 問題が無いときに添える案内 */
  okHint?: string;
  /**
   * この欄の間違いで保存を止めているか。false のとき、LINE の決まりに合わない所は「確認してください」（黄色）で出す
   * （保存済みの内容を開いただけのときに、赤いエラーにしないため）
   */
  blocking?: boolean;
}

export default function FlexJsonField({ value, onChange, rows = 12, emptyHint, okHint, blocking = true }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const check = useMemo(() => checkFlexJsonText(value), [value]);

  const jumpTo = (index: number, line: number) => {
    const area = wrapRef.current?.querySelector('textarea');
    if (!area) return;
    area.focus();
    try {
      area.setSelectionRange(index, Math.min(value.length, index + 1));
    } catch {
      /* 選べない環境ではフォーカスだけ */
    }
    const lineHeight = parseFloat(getComputedStyle(area).lineHeight) || 16;
    area.scrollTop = Math.max(0, (line - 3) * lineHeight);
  };

  const format = () => {
    try {
      onChange(JSON.stringify(JSON.parse(value), null, 2));
    } catch {
      /* 書き間違いがあるときは整えられない */
    }
  };

  const canFormat = check.status === 'ok' || check.status === 'invalid';

  return (
    <div className="space-y-1" ref={wrapRef} data-slot="flex-json-field">
      <Textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={rows}
        spellCheck={false}
        aria-invalid={check.status === 'syntax' || (check.status === 'invalid' && blocking)}
        className={'font-mono text-[11px] ' + (check.status === 'syntax' || (check.status === 'invalid' && blocking) ? 'border-destructive' : '')}
        placeholder='{"type":"bubble", ...}'
      />

      {check.status === 'empty' && <p className="text-[11px] text-muted-foreground">{emptyHint ?? 'Flex Message Simulator などで作った JSON（bubble / carousel）を貼り付けてください'}</p>}

      {check.status === 'syntax' && (
        <div className="space-y-1.5 rounded-md border border-destructive/40 bg-destructive/5 p-2 text-xs" role="alert" data-slot="flex-json-error">
          <p className="font-medium text-destructive">JSON の書き方に間違いがあります（このままでは保存できません）</p>
          <p>
            <span className="font-medium">
              {check.error.line} 行目・左から {check.error.column} 文字目のあたり:
            </span>{' '}
            {check.error.message}
          </p>
          <pre className="overflow-x-auto rounded bg-background p-1.5 font-mono text-[11px] leading-4" data-slot="flex-json-error-excerpt">
            {check.error.excerpt.map((l) => (
              <div key={l.no} className={l.current ? 'bg-destructive/10 text-destructive' : 'text-muted-foreground'}>
                <span className="inline-block w-8 select-none pr-2 text-right opacity-70">{l.no}</span>
                {l.text || ' '}
              </div>
            ))}
            <div className="text-destructive">
              <span className="inline-block w-8" />
              {' '.repeat(Math.max(0, check.error.column - 1))}▲ ここ
            </div>
          </pre>
          {check.error.hint && <p className="text-muted-foreground">直し方: {check.error.hint}</p>}
          <Button type="button" size="sm" variant="outline" className="h-7 bg-background text-xs" data-slot="flex-json-error-jump" onClick={() => jumpTo(check.error.index, check.error.line)}>
            間違いの場所へ移動
          </Button>
        </div>
      )}

      {check.status === 'invalid' && (
        <div
          className={'space-y-1.5 rounded-md border p-2 text-xs ' + (blocking ? 'border-destructive/40 bg-destructive/5' : 'border-amber-300 bg-amber-50')}
          role={blocking ? 'alert' : undefined}
          data-slot="flex-json-issues"
        >
          <p className={'font-medium ' + (blocking ? 'text-destructive' : 'text-amber-800')}>
            {blocking
              ? 'JSON としては読めますが、LINE で送れない所があります（' + check.issues.filter((x) => x.level === 'error').length + ' 件。このままでは保存できません）'
              : 'LINE で送れないおそれのある所があります（確認してください）'}
          </p>
          <ul className="list-disc space-y-0.5 pl-4">
            {check.issues.slice(0, ISSUES_SHOWN).map((issue, i) => (
              <li key={i}>{describeFlexSpecIssue(issue)}</li>
            ))}
          </ul>
          {check.issues.length > ISSUES_SHOWN && <p className="text-muted-foreground">ほか {check.issues.length - ISSUES_SHOWN} 件（上から直すと、続きが出ます）</p>}
        </div>
      )}

      {check.status === 'ok' && (
        <div className="space-y-1 text-[11px]" data-slot="flex-json-ok">
          <p className="text-emerald-700">
            ✓ JSON は正しく読み取れました（{check.contents.type === 'carousel' ? 'カード ' + check.summary.bubbles + ' 枚' : 'カード 1 枚'}・{Math.max(1, Math.round(check.summary.bytes / 1024))}KB / 上限 {LINE_FLEX_MAX_JSON_BYTES / 1024}KB）
          </p>
          {check.warnings.map((issue, i) => (
            <p key={i} className="text-amber-700">
              注意: {describeFlexSpecIssue(issue)}
            </p>
          ))}
          {okHint && <p className="text-muted-foreground">{okHint}</p>}
        </div>
      )}

      {canFormat && (
        <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-[11px] text-muted-foreground" data-slot="flex-json-format" onClick={format}>
          見やすく整える（改行と字下げ）
        </Button>
      )}
    </div>
  );
}
