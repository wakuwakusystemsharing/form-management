'use client';

/**
 * ヒアリングシートの入力画面（アンケートフォーム）
 * 予約フォームのシートと同じ作り: 画面共有で映ってよい（このシートの内容だけ）・最低限の項目 + 質問ごとの「詳細」・「あとで確認」
 */
import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { HearingShell, MeetingFields, SaveBar, SectionCard } from '@/components/hearing/HearingParts';
import { normalizeHearingInput, validateHearingInput } from '@/lib/hearing-sheet';
import {
  emptySurveyOption,
  emptySurveyQuestion,
  isSurveyChoiceType,
  SURVEY_HEARING_LIMITS,
  SURVEY_HEARING_TYPES,
  SURVEY_SECTION_GUIDES,
  surveyCustomerFieldChoices,
  surveySectionStatuses,
} from '@/lib/hearing-survey';
import type { HearingStatus, SurveyHearingData, SurveyHearingOption, SurveyHearingQuestion } from '@/types/hearing';

export interface SurveyEditorValue {
  store_name: string;
  meeting_date: string;
  staff_name: string;
  survey: SurveyHearingData;
  pending: string[];
}

interface Props {
  value: SurveyEditorValue;
  onChange: (next: SurveyEditorValue) => void;
  onSave: (status: HearingStatus) => void;
  saving: boolean;
  readOnly?: boolean;
}

export default function SurveySheetEditor({ value, onChange, onSave, saving, readOnly }: Props) {
  const s = value.survey;
  const [active, setActive] = useState('meeting');
  /** 「詳細」を開いている質問（番号） */
  const [openDetail, setOpenDetail] = useState<number[]>([]);
  const set = (patch: Partial<SurveyHearingData>) => onChange({ ...value, survey: { ...s, ...patch } });
  const setQuestion = (i: number, patch: Partial<SurveyHearingQuestion>) => set({ questions: s.questions.map((q, k) => (k === i ? { ...q, ...patch } : q)) });
  const setOption = (i: number, oi: number, patch: Partial<SurveyHearingOption>) =>
    setQuestion(i, { options: s.questions[i].options.map((o, k) => (k === oi ? { ...o, ...patch } : o)) });
  const togglePending = (key: string) =>
    onChange({ ...value, pending: value.pending.includes(key) ? value.pending.filter((k) => k !== key) : [...value.pending, key] });
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= s.questions.length) return;
    const next = [...s.questions];
    [next[i], next[j]] = [next[j], next[i]];
    set({ questions: next });
    setOpenDetail([]);
  };

  const statuses = useMemo(() => surveySectionStatuses({ ...value, meeting_date: value.meeting_date || null }), [value]);
  const missing = useMemo(() => validateHearingInput(normalizeHearingInput({ ...value, kind: 'survey', status: 'ready' })), [value]);
  const common = { active, onActivate: setActive, pending: value.pending, onTogglePending: togglePending, readOnly };
  const heading = (id: string) => SURVEY_SECTION_GUIDES.find((g) => g.id === id)?.heading || '';

  return (
    <HearingShell guides={SURVEY_SECTION_GUIDES} statuses={statuses} active={active} onActivate={setActive} slot="survey-editor">
      <SectionCard id="meeting" heading={heading('meeting')} {...common} pendingKey={null}>
        <MeetingFields value={value} onChange={(patch) => onChange({ ...value, ...patch })} />
      </SectionCard>

      <SectionCard
        id="form"
        heading={heading('form')}
        pendingKey="survey_form"
        {...common}
        detail={
          <div className="space-y-1">
            <Label htmlFor="sv-notice">答える前に読んでほしい注意書き（任意）</Label>
            <Textarea id="sv-notice" rows={3} value={s.notice} maxLength={SURVEY_HEARING_LIMITS.text} onChange={(e) => set({ notice: e.target.value })} />
          </div>
        }
      >
        <div className="space-y-1">
          <Label htmlFor="sv-form-name">フォーム名 <span className="text-destructive">*</span></Label>
          <Input id="sv-form-name" value={s.form_name} maxLength={SURVEY_HEARING_LIMITS.name} onChange={(e) => set({ form_name: e.target.value })} placeholder="例: カウンセリングシート" />
        </div>
      </SectionCard>

      <SectionCard id="questions" heading={heading('questions')} hint="質問文・答え方・必須かどうかを入れます。選んでもらう質問は、選択肢も入れます。" pendingKey="survey_questions" {...common}>
        {s.questions.map((q, i) => {
          const choice = isSurveyChoiceType(q.type);
          const detailOpen = openDetail.includes(i);
          const fields = surveyCustomerFieldChoices(q.type);
          return (
            <div key={i} className="space-y-2 rounded-lg border bg-background p-3" data-slot="survey-question">
              <div className="flex flex-wrap items-center gap-2">
                <span className="w-8 shrink-0 text-sm font-semibold">Q{i + 1}</span>
                <Input className="min-w-0 flex-1 basis-64" value={q.title} maxLength={SURVEY_HEARING_LIMITS.title} placeholder="質問文（例: ご来店のきっかけを教えてください）" aria-label={`質問 ${i + 1}`} onChange={(e) => setQuestion(i, { title: e.target.value })} />
                <select className="h-10 rounded-md border bg-background px-2 text-sm" value={q.type} aria-label="答え方" onChange={(e) => {
                  const type = e.target.value as SurveyHearingQuestion['type'];
                  const nextChoice = isSurveyChoiceType(type);
                  setQuestion(i, {
                    type,
                    options: nextChoice ? (q.options.length > 0 ? q.options : [emptySurveyOption(), emptySurveyOption()]) : [],
                    allow_other: nextChoice ? q.allow_other : false,
                    customer_field: surveyCustomerFieldChoices(type).some((c) => c.value === q.customer_field) ? q.customer_field : '',
                  });
                }}>
                  {SURVEY_HEARING_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                </select>
                <label className="flex cursor-pointer items-center gap-1.5 text-sm">
                  <input type="checkbox" className="h-4 w-4" checked={q.required} onChange={(e) => setQuestion(i, { required: e.target.checked })} />
                  必須
                </label>
                <div className="ml-auto flex items-center">
                  <Button type="button" variant="ghost" size="sm" aria-label="上へ" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="h-4 w-4" /></Button>
                  <Button type="button" variant="ghost" size="sm" aria-label="下へ" disabled={i === s.questions.length - 1} onClick={() => move(i, 1)}><ArrowDown className="h-4 w-4" /></Button>
                  <Button type="button" variant="ghost" size="sm" aria-label="この質問を消す" disabled={s.questions.length <= 1} onClick={() => { set({ questions: s.questions.filter((_, k) => k !== i) }); setOpenDetail([]); }}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>

              {choice && (
                <div className="space-y-1.5 pl-10">
                  {q.options.map((o, oi) => (
                    <div key={oi} className="space-y-1.5" data-slot="survey-option">
                      <div className="flex items-center gap-2">
                        <Input value={o.label} maxLength={SURVEY_HEARING_LIMITS.name} placeholder={`選択肢 ${oi + 1}`} aria-label={`選択肢 ${oi + 1}`} onChange={(e) => setOption(i, oi, { label: e.target.value })} />
                        <Button type="button" variant="ghost" size="sm" aria-label="この選択肢を消す" onClick={() => setQuestion(i, { options: q.options.filter((_, k) => k !== oi) })}>
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                      {detailOpen && (
                        <div className="grid gap-2 pl-4 sm:grid-cols-2">
                          <Input value={o.follow_up} maxLength={SURVEY_HEARING_LIMITS.title} placeholder="選んだ人に追加で聞く質問（任意）" aria-label={`選択肢 ${oi + 1} を選んだ人に追加で聞く質問`} onChange={(e) => setOption(i, oi, { follow_up: e.target.value })} />
                          <Input value={o.tag} maxLength={30} placeholder="選んだ人に付けるタグ（任意）" aria-label={`選択肢 ${oi + 1} を選んだ人に付けるタグ`} onChange={(e) => setOption(i, oi, { tag: e.target.value })} />
                        </div>
                      )}
                    </div>
                  ))}
                  <Button type="button" variant="ghost" size="sm" className="h-8 text-xs" disabled={q.options.length >= SURVEY_HEARING_LIMITS.options} onClick={() => setQuestion(i, { options: [...q.options, emptySurveyOption()] })} data-slot="survey-add-option">
                    <Plus className="mr-1 h-3.5 w-3.5" />選択肢を足す
                  </Button>
                </div>
              )}

              <div className="pl-10">
                <Button type="button" variant="outline" size="sm" aria-expanded={detailOpen} data-slot="survey-question-detail"
                  onClick={() => setOpenDetail((list) => (list.includes(i) ? list.filter((k) => k !== i) : [...list, i]))}>
                  {detailOpen ? <ChevronUp className="mr-1 h-4 w-4" /> : <ChevronDown className="mr-1 h-4 w-4" />}
                  詳細
                </Button>
                {detailOpen && (
                  <div className="mt-2 space-y-3 rounded-lg bg-muted/40 p-3" data-slot="survey-question-detail-body">
                    {choice && (
                      <>
                        <p className="text-xs text-muted-foreground">選択肢ごとに、「選んだ人に追加で聞く質問」と「選んだ人に付けるタグ」を入れられます（上の選択肢の下に欄が出ています）。</p>
                        <label className="flex cursor-pointer items-center gap-2 text-sm">
                          <input type="checkbox" className="h-4 w-4" checked={q.allow_other} onChange={(e) => setQuestion(i, { allow_other: e.target.checked })} />
                          選択肢の最後に「その他（自由に書く）」を足す
                        </label>
                      </>
                    )}
                    {fields.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2">
                        <Label htmlFor={`sv-field-${i}`} className="shrink-0">回答を顧客情報に入れる</Label>
                        <select id={`sv-field-${i}`} className="h-10 rounded-md border bg-background px-2 text-sm" value={q.customer_field} onChange={(e) => setQuestion(i, { customer_field: e.target.value })}>
                          <option value="">{q.type === 'birthday' || q.type === 'address' ? '自動（誕生日・住所に入れる）' : '入れない'}</option>
                          {fields.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
                        </select>
                      </div>
                    )}
                    <div className="space-y-1">
                      <Label htmlFor={`sv-desc-${i}`}>質問の下に出す説明（任意。同意してもらう文など）</Label>
                      <Textarea id={`sv-desc-${i}`} rows={2} value={q.description} maxLength={SURVEY_HEARING_LIMITS.text} onChange={(e) => setQuestion(i, { description: e.target.value })} />
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })}
        <Button type="button" variant="outline" size="sm" disabled={s.questions.length >= SURVEY_HEARING_LIMITS.questions} onClick={() => set({ questions: [...s.questions, emptySurveyQuestion()] })} data-slot="survey-add-question">
          <Plus className="mr-1 h-4 w-4" />質問を足す
        </Button>
      </SectionCard>

      <SectionCard id="after" heading={heading('after')} hint="答えてくれた方へ、続けて自動で返したいものがあるときに入れます（無ければ空のままで構いません）。" pendingKey="survey_after" {...common}>
        <div className="space-y-1">
          <Label htmlFor="sv-second">送信のあと、トークに続けて送る 2 通目の文（任意）</Label>
          <Input id="sv-second" value={s.second_message} maxLength={100} onChange={(e) => set({ second_message: e.target.value })} placeholder="例: アンケート回答完了" />
          <p className="text-xs text-muted-foreground">この文に合わせて、公式 LINE の応答メッセージ（お礼・クーポンなど）を自動で返せます。</p>
        </div>
      </SectionCard>

      <SectionCard id="memo" heading={heading('memo')} hint="上の項目に無いご要望は、ここに書きます（構築のときに反映します）。" {...common} pendingKey={null}>
        <Textarea rows={4} value={s.memo} maxLength={SURVEY_HEARING_LIMITS.memo} onChange={(e) => set({ memo: e.target.value })} aria-label="そのほかの要望" />
      </SectionCard>

      {!readOnly && <SaveBar missing={missing} canDraft={!!value.store_name.trim()} saving={saving} onSave={onSave} />}
    </HearingShell>
  );
}
