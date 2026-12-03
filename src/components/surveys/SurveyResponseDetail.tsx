'use client';

/**
 * アンケートの回答 1 件の中身（アンケート名・回答した日時・回答した人・質問と回答）
 *
 * - アンケート管理タブの右の欄と、狭い画面で重ねて開く画面で同じものを使う
 * - 表示するだけ。LINE のユーザー ID は出さない
 */
import { UserRound } from 'lucide-react';
import { reservationDayLabel } from '@/lib/reservation-list';
import { surveyAnswerEntries, surveyRespondentName, surveySubmittedParts, type SurveyResponseRow } from '@/lib/survey-response-list';

export interface SurveyResponseDetailProps {
  response: SurveyResponseRow;
  formName: string;
  /** 今日（YYYY-MM-DD。日本時間） */
  today: string;
  /** 顧客詳細を開く（顧客管理を出している店舗だけ渡す） */
  onOpenCustomer?: (customerId: string) => void;
}

export default function SurveyResponseDetail({ response, formName, today, onOpenCustomer }: SurveyResponseDetailProps) {
  const { date, time } = surveySubmittedParts(response.submitted_at);
  const day = date ? reservationDayLabel(date, today) : null;
  const when = day ? `${day.label}${day.sub ? ` ${day.sub}` : ''}${time ? `　${time}` : ''}` : '日時なし';
  const name = surveyRespondentName(response);
  const entries = surveyAnswerEntries(response);
  const customerId = typeof response.customer_id === 'string' && response.customer_id ? response.customer_id : null;

  return (
    <div className="space-y-4" data-slot="survey-response-detail">
      <header>
        <p className="text-xs font-semibold text-muted-foreground">{formName}</p>
        <h3 className="mt-0.5 break-words text-lg font-bold leading-snug">{name || '名前なし'}</h3>
        <p className="text-[13px] tabular-nums text-muted-foreground">{when} に回答</p>
        {!name && <p className="mt-1 text-xs text-muted-foreground">LINE の表示名を受け取れなかった回答です</p>}
      </header>

      {customerId && onOpenCustomer && (
        <button
          type="button"
          onClick={() => onOpenCustomer(customerId)}
          className="dash-press inline-flex min-h-10 items-center gap-1.5 rounded-full bg-card px-4 text-sm font-semibold ring-1 ring-inset ring-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <UserRound className="h-4 w-4" aria-hidden="true" />
          顧客を開く
        </button>
      )}

      {entries.length === 0 ? (
        <p className="rounded-xl bg-background px-3 py-6 text-center text-sm text-muted-foreground">回答の内容がありません</p>
      ) : (
        <dl className="divide-y divide-border rounded-xl bg-background px-3" data-slot="survey-response-answers">
          {entries.map((entry, index) => (
            <div key={`${index}-${entry.label}`} className="py-2.5">
              <dt className="break-words text-xs font-medium text-muted-foreground">{entry.label}</dt>
              <dd className={`mt-0.5 whitespace-pre-wrap break-words text-sm ${entry.value.trim() ? '' : 'text-muted-foreground'}`}>{entry.value.trim() ? entry.value : '（回答なし）'}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
