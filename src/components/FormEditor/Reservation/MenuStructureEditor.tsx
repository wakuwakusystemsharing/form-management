'use client';

import { copyOptionsToMenus, describeOptionCopyResult, listOptionCopyTargets, type OptionCopyMode, type OptionCopyResult } from '@/lib/menu-option-copy';
import { SELECT_SEARCH_DEFAULT_UNKNOWN_LABEL, SELECT_SEARCH_UNKNOWN_LABEL_MAX } from '@/lib/searchable-select';
import { CHOICE_SIZE_OPTIONS, CHOICE_TYPE_SELECT_OPTIONS, choiceTypeKey, isCheckboxStyle, parseChoiceTypeKey, resolveChoiceSize } from '@/lib/choice-style';
import type { ChoiceSize } from '@/lib/choice-style';
import { DEFAULT_MENU_HEADING, DEFAULT_OPTIONS_HEADING, HEADING_CONTENT_ORDER_OPTIONS, HEADING_CONTENT_TEXT_MAX, MENU_HEADING_MAX, normalizeOwnOptionsHeading, resolveMenuHeadings } from '@/lib/menu-headings';
import type { HeadingContentOrder } from '@/lib/menu-headings';
import { ColoredTextToolbar } from '@/components/FormEditor/Survey/SurveyContentBlockEditor';
import React, { useState } from 'react';
import { AdditionalQuestion, Form, MenuCategory, MenuItem, MenuOption, OptionExtraMessage, StaffScheduleSettings, SubMenuItem } from '@/types/form';
import { ADDITIONAL_QUESTION_MAX_DEPTH, countAdditionalQuestionsDeep } from '@/lib/additional-question-tree';
import OptionExtraMessageEditor, { optionSettingsButtonLabel } from '../OptionExtraMessageEditor';
import TagInput from '@/components/customers/TagInput';
import StaffScheduleEditor from './StaffScheduleEditor';
import CategoryContentBlocksEditor from './CategoryContentBlocksEditor';
import SubOptionsEditor from './SubOptionsEditor';
import VisitCategoryDurationEditor from './VisitCategoryDurationEditor';
import MenuAvailabilityEditor from './MenuAvailabilityEditor';
import { toMenuAvailabilityValue, validateMenuAvailability, menuAvailabilityFieldsToSave, type MenuAvailabilityValue } from '@/lib/menu-availability';
import MenuCapacityEditor, { toMenuCapacityValue, type MenuCapacityValue } from './MenuCapacityEditor';
import { menuCapacityFieldsToSave } from '@/lib/menu-capacity';
import PriceRangeFields from './PriceRangeFields';
import { itemPriceText, normalizePriceLabel, sanitizePriceMax } from '@/lib/price-range';
import { subOptionsFieldsToSave, toSubOptionsEditorValue, type SubOptionsEditorValue } from '@/lib/sub-options';
import type { CategoryContentBlock } from '@/lib/category-content-blocks';
import { countStaffScheduleOverrides } from '@/lib/staff-schedule';
import { formatNominationFee, sanitizeNominationFee, NOMINATION_FEE_MAX } from '@/lib/nomination-fee';
import { GOOGLE_EVENT_COLORS } from '@/lib/google-event-colors';
import { fetchWithAuth } from '@/lib/client-auth';
import { buildMenuInfoText } from '@/lib/menu-info-text';
import { getReservationFormName } from '@/lib/form-display-name';

// テキストブロックの文字色プリセット
const CONTENT_TEXT_COLORS: Array<{ label: string; hex: string }> = [
  { label: '赤', hex: '#dc2626' },
  { label: '青', hex: '#2563eb' },
  { label: '緑', hex: '#16a34a' },
  { label: 'オレンジ', hex: '#ea580c' },
];

// 編集画面プレビュー用: [color=#xxxxxx]〜[/color] タグ付きテキストを安全な HTML に変換
function renderContentTextPreview(text: string): string {
  return text
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
    .replace(/\[color=(#[0-9a-fA-F]{3,8})\]/g, '<span style="color:$1">')
    .replace(/\[\/color\]/g, '</span>')
    .replace(/\n/g, '<br>');
}

/**
 * 見出しの下に表示するテキスト / 画像の編集（メニュー欄・オプション欄で共用）。
 * テキストは「画像orテキスト設置」と同じ [color=#rrggbb] の色タグ、画像は /api/upload/menu-image にアップロード
 */
function HeadingContentEditor({
  idPrefix, storeId, text, imageUrl, order, theme, onChange,
}: {
  idPrefix: string;
  storeId: string;
  text: string;
  imageUrl: string;
  order: HeadingContentOrder;
  theme: ThemeType;
  onChange: (patch: { text?: string; image?: string; order?: HeadingContentOrder }) => void;
}) {
  const themeClasses = getThemeClasses(theme);
  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);
  const [uploading, setUploading] = useState(false);

  const uploadImage = async (file: File) => {
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file, file.name);
      formData.append('storeId', storeId);
      formData.append('menuId', `heading_${idPrefix}`);
      if (imageUrl) formData.append('oldImageUrl', imageUrl);
      const res = await fetchWithAuth('/api/upload/menu-image', { method: 'POST', body: formData, credentials: 'include' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        alert(`アップロードに失敗しました: ${json.error || ''}`);
        return;
      }
      onChange({ image: json.url });
    } catch (e) {
      console.error('Heading content image upload error:', e);
      alert('アップロードに失敗しました');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className={`mt-2 p-3 rounded-md space-y-2 ${themeClasses.highlight}`}>
      <p className={`text-xs ${themeClasses.text.secondary}`}>見出しの下に表示するテキスト / 画像（任意）</p>
      <textarea
        ref={textareaRef}
        value={text}
        maxLength={HEADING_CONTENT_TEXT_MAX}
        onChange={(e) => onChange({ text: e.target.value })}
        placeholder="見出しの下に表示するテキスト（空なら表示しません）"
        rows={3}
        className={`w-full text-sm rounded-md border px-3 py-2 resize-none focus:outline-none focus:ring-2 focus:ring-cyan-500 ${
          theme === 'light'
            ? 'bg-white border-gray-300 text-gray-900 placeholder-gray-400'
            : 'bg-gray-700 border-gray-600 text-white placeholder-gray-500'
        }`}
      />
      <ColoredTextToolbar getTextarea={() => textareaRef.current} value={text} onChange={(next) => onChange({ text: next })} />
      {text.trim() && (
        <div>
          <p className={`text-[10px] ${themeClasses.text.tertiary} mb-1`}>フォーム上の表示イメージ:</p>
          <div
            className="text-sm rounded border p-3 leading-relaxed"
            style={{ backgroundColor: '#f7f8fa', color: '#333' }}
            dangerouslySetInnerHTML={{ __html: renderContentTextPreview(text) }}
          />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={imageUrl} alt="見出し下の画像" className="max-h-24 rounded-md border" />
        ) : (
          <span className={`text-xs ${themeClasses.text.tertiary}`}>画像は未設定です</span>
        )}
        <label className={`inline-block px-2 py-1 text-xs rounded-md cursor-pointer ${themeClasses.button.secondary}`}>
          {uploading ? 'アップロード中…' : (imageUrl ? '画像を変更' : '画像をアップロード')}
          <input
            type="file"
            accept="image/*"
            className="hidden"
            disabled={uploading}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) uploadImage(file);
              e.target.value = '';
            }}
          />
        </label>
        {imageUrl && (
          <button type="button" onClick={() => onChange({ image: '' })} className="px-2 py-1 text-xs rounded-md text-red-500 hover:text-red-400">
            画像を削除
          </button>
        )}
      </div>
      {text.trim() && imageUrl && (
        <div className="flex items-center gap-2">
          <span className={`text-xs ${themeClasses.text.secondary}`}>並び順:</span>
          <select
            value={order}
            onChange={(e) => onChange({ order: e.target.value as HeadingContentOrder })}
            className={`${themeClasses.input} text-sm`}
          >
            {HEADING_CONTENT_ORDER_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
      )}
    </div>
  );
}


import { getThemeClasses, ThemeType } from '../FormEditorTheme';
import ImageCropperModal from './ImageCropperModal';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';

interface MenuStructureEditorProps {
  form: Form;
  onUpdate: (form: Form) => void;
  theme?: ThemeType;
}

interface MenuItemModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (menuItem: MenuItem) => void;
  menuItem?: MenuItem;
  categoryId: string;
  genderEnabled: boolean;  // 性別機能が有効かどうか
  theme?: 'light' | 'dark';
  form: Form; // Form object for store_id
  /** カテゴリー共通オプションの編集として使う（「オプションのオプション」の欄を出す） */
  asCategoryOption?: boolean;
  /** メニューオプションを別のメニューにコピーする（渡したときだけ「別のメニューにコピー」を出す。戻り値 = コピー先ごとの結果） */
  onCopyOptions?: (options: MenuOption[], targetMenuIds: string[], mode: OptionCopyMode) => OptionCopyResult['results'];
}

interface MenuOptionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (option: MenuOption) => void;
  option?: MenuOption;
  theme?: 'light' | 'dark';
  /** その予約フォームの営業時間・ルール（対応時間設定の「営業時間設定を反映」ボタンに使う） */
  calendarSettings?: Form['config']['calendar_settings'] | null;
}

interface SubMenuItemModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (subMenuItem: SubMenuItem) => void;
  subMenuItem?: SubMenuItem;
  theme?: 'light' | 'dark';
  form: Form; // Form object for store_id
}

// 金額フォーマット用のヘルパー関数
const formatPrice = (value: string): string => {
  // カンマを除去して数値のみ取得
  const numericValue = value.replace(/,/g, '');
  if (!numericValue) return '';
  // 数値に変換
  const num = parseInt(numericValue, 10);
  if (isNaN(num)) return '';
  
  // カンマ区切りでフォーマット（環境に依存しない実装）
  return num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
};

const parsePrice = (value: string): string => {
  // カンマを除去して数値のみ返す
  return value.replace(/,/g, '');
};

// メニュー / オプション選択時に表示される「追加質問」の編集 UI（メニュー編集・オプション編集モーダルで共用）。
// 回答タイプが 単一選択 / 複数選択 / ドロップダウン のときは、選択肢ごとにさらに追加質問を付けられる（自分自身を入れ子で描く。
// depth = 何段目か。ADDITIONAL_QUESTION_MAX_DEPTH 段まで。src/lib/additional-question-tree.ts）
const AdditionalQuestionsEditor: React.FC<{
  questions: AdditionalQuestion[];
  onChange: (questions: AdditionalQuestion[]) => void;
  theme?: 'light' | 'dark';
  depth?: number;
  /** 入れ子のとき: どの選択肢を選んだら表示されるか（見出しに使う） */
  parentChoiceLabel?: string;
}> = ({ questions, onChange, theme = 'dark', depth = 1, parentChoiceLabel }) => {
  const themeClasses = getThemeClasses(theme);
  const canNest = depth < ADDITIONAL_QUESTION_MAX_DEPTH;
  // 選択肢の「追加質問」（入れ子）の開閉（`${質問 index}:${選択肢 index}`）
  const [openNestedPanels, setOpenNestedPanels] = useState<Set<string>>(new Set());
  const toggleNestedPanel = (key: string) => {
    setOpenNestedPanels((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };
  // 選択肢の「設定」パネル（送信時の追加メッセージ）の開閉（`${質問 index}:${選択肢 index}`）
  const [openSettingPanels, setOpenSettingPanels] = useState<Set<string>>(new Set());
  const toggleSettingPanel = (key: string) => {
    setOpenSettingPanels((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };

  const updateQuestion = (index: number, patch: Partial<AdditionalQuestion>) => {
    const next = [...questions];
    next[index] = { ...next[index], ...patch };
    onChange(next);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex-1">
          <h4 className={`text-md font-medium ${themeClasses.text.primary} border-b ${themeClasses.divider} pb-2`}>
            {depth > 1 ? `「${parentChoiceLabel || '選択肢'}」の追加質問` : '追加質問'}
          </h4>
          <p className={`text-xs ${themeClasses.text.tertiary} mt-1`}>
            {depth > 1
              ? `予約フォームで「${parentChoiceLabel || 'この選択肢'}」が選ばれたときだけ表示される質問です`
              : '予約フォームでこの項目が選択されたときに表示される質問です'}
          </p>
        </div>
        <button
          onClick={() => onChange([
            ...questions,
            { id: `aq_${Math.random().toString(36).substr(2, 9)}`, type: 'text', title: '新しい質問', required: false },
          ])}
          className={`px-3 py-1 text-sm rounded-md ${themeClasses.button.primary} ml-2 shrink-0`}
        >
          質問を追加
        </button>
      </div>

      {questions.length === 0 ? (
        <p className={`text-sm py-4 text-center rounded-md ${themeClasses.emptyState}`}>
          まだ追加質問がありません
        </p>
      ) : (
        <div className="space-y-3">
          {questions.map((q, index) => (
            <div key={q.id} className={`${themeClasses.card} border rounded-lg p-3`}>
              <div className="flex justify-between items-start mb-3">
                <div className="flex items-center space-x-2 flex-1">
                  <span className={`${themeClasses.badge} px-2 py-1 rounded text-xs`}>{index + 1}</span>
                  <input
                    type="text"
                    value={q.title}
                    onChange={(e) => updateQuestion(index, { title: e.target.value })}
                    className={`flex-1 ${themeClasses.input} text-sm`}
                    placeholder="質問名"
                  />
                </div>
                <div className="flex items-center space-x-1 ml-2">
                  <button
                    onClick={() => {
                      if (index > 0) {
                        const next = [...questions];
                        [next[index - 1], next[index]] = [next[index], next[index - 1]];
                        onChange(next);
                      }
                    }}
                    disabled={index === 0}
                    className={`${themeClasses.text.secondary} disabled:opacity-30`}
                  >
                    ↑
                  </button>
                  <button
                    onClick={() => {
                      if (index < questions.length - 1) {
                        const next = [...questions];
                        [next[index], next[index + 1]] = [next[index + 1], next[index]];
                        onChange(next);
                      }
                    }}
                    disabled={index === questions.length - 1}
                    className={`${themeClasses.text.secondary} disabled:opacity-30`}
                  >
                    ↓
                  </button>
                  <button
                    onClick={() => {
                      if (window.confirm('この質問を削除してもよろしいですか？')) {
                        onChange(questions.filter((_, i) => i !== index));
                      }
                    }}
                    className="text-red-400 hover:text-red-300 ml-2"
                  >
                    ×
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-3">
                <div>
                  <label className={`block text-xs ${themeClasses.text.secondary} mb-1`}>回答タイプ</label>
                  <select
                    value={choiceTypeKey(q.type, q.choice_style)}
                    onChange={(e) => {
                      // 単一 / 複数選択は「ボタン式 / チェックボックス式」をキーで表し、type と choice_style に分けて保存する
                      const parsed = parseChoiceTypeKey(e.target.value);
                      const newType = parsed.type as AdditionalQuestion['type'];
                      const needsOptions = newType === 'radio' || newType === 'checkbox' || newType === 'select';
                      updateQuestion(index, {
                        type: newType,
                        choice_style: parsed.choice_style,
                        options: needsOptions ? (q.options || [{ label: '', value: '' }]) : undefined,
                        ...(newType === 'checkbox' ? {} : { max_select: undefined }),
                      });
                    }}
                    className={`w-full ${themeClasses.input} text-sm`}
                  >
                    <option value="text">テキスト入力 (1行)</option>
                    <option value="textarea">テキスト入力 (複数行)</option>
                    <option value="date">日付選択</option>
                    <option value="datetime">日時選択</option>
                    <option value="birthday">誕生日選択</option>
                    <option value="address">住所入力</option>
                    <option value="select">ドロップダウン選択</option>
                    {CHOICE_TYPE_SELECT_OPTIONS.map((o) => (
                      <option key={o.key} value={o.key}>{o.label}</option>
                    ))}
                  </select>
                  {isCheckboxStyle(q) && (
                    <div className="flex items-center gap-2 mt-1">
                      <span className={`text-xs ${themeClasses.text.secondary} whitespace-nowrap`}>チェックボックスの大きさ</span>
                      <select
                        value={resolveChoiceSize(q)}
                        onChange={(e) => updateQuestion(index, { choice_size: e.target.value as ChoiceSize })}
                        className={`${themeClasses.input} text-sm w-24`}
                      >
                        {CHOICE_SIZE_OPTIONS.map((s) => (
                          <option key={s.value} value={s.value}>{s.label}</option>
                        ))}
                      </select>
                      <span className={`text-[10px] ${themeClasses.text.tertiary}`}>1 列で表示。行全体をタップで選べます</span>
                    </div>
                  )}
                  {q.type === 'checkbox' && (
                    <div className="mt-1" data-slot="aq-max-select">
                      <label className="flex items-center gap-2">
                        <span className={`text-xs ${themeClasses.text.secondary} whitespace-nowrap`}>選択できる最大数</span>
                        <select
                          value={q.max_select ?? ''}
                          onChange={(e) => updateQuestion(index, { max_select: e.target.value ? Number(e.target.value) : undefined })}
                          className={`${themeClasses.input} text-sm w-28`}
                        >
                          <option value="">制限なし</option>
                          {Array.from({ length: Math.max((q.options || []).length - 1, q.max_select ?? 0) }, (_, i) => i + 1).map((n) => (
                            <option key={n} value={n}>{n}つまで</option>
                          ))}
                        </select>
                      </label>
                      <p className={`text-[10px] ${themeClasses.text.tertiary} mt-0.5`}>
                        上限を選ぶと、質問名の横に「（2つまで選択できます）」のように表示されます（選択肢の数より少ない数を選べます）
                      </p>
                    </div>
                  )}
                </div>
                <div className="flex items-center mt-6">
                  <label className="flex items-center space-x-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={q.required}
                      onChange={(e) => updateQuestion(index, { required: e.target.checked })}
                      className="h-4 w-4 rounded"
                    />
                    <span className={`text-sm ${themeClasses.text.secondary}`}>必須項目にする</span>
                  </label>
                </div>
              </div>

              <label className="flex items-start space-x-2 cursor-pointer mb-3">
                <input
                  type="checkbox"
                  checked={q.show_below_choice === true}
                  onChange={(e) => updateQuestion(index, { show_below_choice: e.target.checked })}
                  className="h-4 w-4 rounded mt-0.5"
                />
                <span className={`text-sm ${themeClasses.text.secondary}`}>
                  選択したボタンのすぐ下に表示する
                  <span className={`block text-xs ${themeClasses.text.tertiary}`}>OFF のときは項目の後ろにまとめて表示されます</span>
                </span>
              </label>

              {(q.type === 'text' || q.type === 'textarea') && (
                <div className="mb-1">
                  <label className={`block text-xs ${themeClasses.text.secondary} mb-1`}>プレースホルダー（任意）</label>
                  <input
                    type="text"
                    value={q.placeholder || ''}
                    onChange={(e) => updateQuestion(index, { placeholder: e.target.value })}
                    className={`w-full ${themeClasses.input} text-sm`}
                    placeholder="例: ご希望の内容を入力してください"
                  />
                </div>
              )}

              {(q.type === 'radio' || q.type === 'checkbox' || q.type === 'select') && (
                <div className={`${theme === 'light' ? 'bg-gray-50' : 'bg-gray-900/50'} p-3 rounded border ${theme === 'light' ? 'border-gray-200' : 'border-gray-700'}`}>
                  <label className={`block text-xs ${themeClasses.text.secondary} mb-2`}>選択肢</label>
                  <div className="space-y-2">
                    {(q.options || []).map((opt, optIndex) => {
                      const settingKey = `${index}:${optIndex}`;
                      const nestedCount = countAdditionalQuestionsDeep(opt.additional_questions);
                      const highlight = theme === 'light' ? 'border-[rgb(244,144,49)] text-[rgb(220,125,35)] bg-orange-50' : 'border-cyan-500 text-cyan-300 bg-cyan-950/40';
                      return (
                      <div key={optIndex}>
                        <div className="flex items-center space-x-2">
                          <input
                            type="text"
                            value={opt.label}
                            onChange={(e) => {
                              const newOptions = [...(q.options || [])];
                              newOptions[optIndex] = { ...newOptions[optIndex], label: e.target.value, value: e.target.value };
                              updateQuestion(index, { options: newOptions });
                            }}
                            className={`flex-1 ${themeClasses.input} text-sm`}
                            placeholder={`選択肢 ${optIndex + 1}`}
                          />
                          <button
                            type="button"
                            onClick={() => toggleSettingPanel(settingKey)}
                            title="この選択肢の設定（送信時に追加で送るメッセージ）"
                            className={`shrink-0 px-2 py-1 text-xs rounded border ${opt.extra_message?.enabled === true ? (theme === 'light' ? 'border-[rgb(244,144,49)] text-[rgb(220,125,35)] bg-orange-50' : 'border-cyan-500 text-cyan-300 bg-cyan-950/40') : themeClasses.button.secondary}`}
                          >
                            {optionSettingsButtonLabel(opt.extra_message)}
                          </button>
                          {canNest && (
                            <button
                              type="button"
                              onClick={() => toggleNestedPanel(settingKey)}
                              title="この選択肢が選ばれたときだけ表示する追加質問"
                              data-testid={`aq-nested-toggle-${q.id}-${optIndex}`}
                              className={`shrink-0 px-2 py-1 text-xs rounded border ${nestedCount > 0 || openNestedPanels.has(settingKey) ? highlight : themeClasses.button.secondary}`}
                            >
                              追加質問{nestedCount > 0 ? `(${nestedCount})` : ''}
                            </button>
                          )}
                          <button
                            onClick={() => {
                              if (nestedCount > 0 && !window.confirm('この選択肢に付けた追加質問も一緒に削除されます。よろしいですか？')) return;
                              const newOptions = [...(q.options || [])];
                              newOptions.splice(optIndex, 1);
                              updateQuestion(index, { options: newOptions });
                              // 選択肢の番号がずれるので、開いているパネルは閉じる
                              setOpenNestedPanels(new Set());
                              setOpenSettingPanels(new Set());
                            }}
                            className="text-red-400 hover:text-red-300"
                          >
                            ×
                          </button>
                        </div>
                        {openSettingPanels.has(settingKey) && (
                          <div className="mt-2 ml-2">
                            <OptionExtraMessageEditor
                              targetLabel={opt.label || `選択肢 ${optIndex + 1}`}
                              value={opt.extra_message}
                              idPrefix={`aq-xm-${q.id}-${optIndex}`}
                              theme={theme}
                              onChange={(extra_message) => {
                                const newOptions = [...(q.options || [])];
                                newOptions[optIndex] = { ...newOptions[optIndex], extra_message };
                                updateQuestion(index, { options: newOptions });
                              }}
                            />
                          </div>
                        )}
                        {canNest && openNestedPanels.has(settingKey) && (
                          <div className={`mt-2 ml-2 pl-3 border-l-2 ${theme === 'light' ? 'border-orange-200' : 'border-cyan-800'}`}>
                            <AdditionalQuestionsEditor
                              questions={opt.additional_questions || []}
                              onChange={(nested) => {
                                const newOptions = [...(q.options || [])];
                                newOptions[optIndex] = { ...newOptions[optIndex], additional_questions: nested.length > 0 ? nested : undefined };
                                updateQuestion(index, { options: newOptions });
                              }}
                              theme={theme}
                              depth={depth + 1}
                              parentChoiceLabel={opt.label || `選択肢 ${optIndex + 1}`}
                            />
                          </div>
                        )}
                      </div>
                      );
                    })}
                    <button
                      onClick={() => updateQuestion(index, { options: [...(q.options || []), { label: '', value: '' }] })}
                      className={`text-sm ${theme === 'light' ? 'text-[rgb(244,144,49)] hover:text-[rgb(220,125,35)]' : 'text-cyan-400 hover:text-cyan-300'}`}
                    >
                      + 選択肢を追加
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

const SubMenuItemModal: React.FC<SubMenuItemModalProps> = ({
  isOpen,
  onClose,
  onSave,
  subMenuItem,
  theme = 'dark',
  form
}) => {
  const themeClasses = getThemeClasses(theme);
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [duration, setDuration] = useState('');
  const [description, setDescription] = useState('');
  const [image, setImage] = useState('');
  const [uploading, setUploading] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [cropperOpen, setCropperOpen] = useState(false);
  const [hidePrice, setHidePrice] = useState(false);
  const [hideDuration, setHideDuration] = useState(false);
  // 料金の幅（上限）と、料金の表示の自由入力（src/lib/price-range.ts）
  const [priceMax, setPriceMax] = useState('');
  const [priceLabel, setPriceLabel] = useState('');
  const [extraMessage, setExtraMessage] = useState<OptionExtraMessage | undefined>(undefined);

  React.useEffect(() => {
    if (subMenuItem) {
      setName(subMenuItem.name);
      setPrice(formatPrice(subMenuItem.price.toString()));
      setDuration(subMenuItem.duration.toString());
      setDescription(subMenuItem.description || '');
      setImage(subMenuItem.image || '');
      setHidePrice(subMenuItem.hide_price || false);
      setPriceMax(subMenuItem.price_max ? String(subMenuItem.price_max) : '');
      setPriceLabel(subMenuItem.price_label || '');
      setHideDuration(subMenuItem.hide_duration || false);
      setExtraMessage(subMenuItem.extra_message);
    } else {
      setName('');
      setPrice('');
      setDuration('');
      setDescription('');
      setImage('');
      setHidePrice(false);
      setPriceMax('');
      setPriceLabel('');
      setHideDuration(false);
      setExtraMessage(undefined);
    }
  }, [subMenuItem]);

  const handleSave = () => {
    const newSubMenuItem: SubMenuItem = {
      id: subMenuItem?.id || `submenu_${Date.now()}`,
      name,
      price: parseInt(parsePrice(price)) || 0,
      duration: parseInt(duration) || 0,
      description: description || undefined,
      image: image || undefined,
      hide_price: hidePrice || undefined,
      price_max: sanitizePriceMax(parsePrice(price), priceMax),
      price_label: normalizePriceLabel(priceLabel),
      hide_duration: hideDuration || undefined,
      extra_message: extraMessage
    };
    onSave(newSubMenuItem);
    onClose();
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent
        className="max-w-md max-h-[90vh] overflow-y-auto"
        onPointerDownOutside={(e) => e.preventDefault()}
        onInteractOutside={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>
            {subMenuItem ? 'サブメニュー編集' : '新規サブメニュー追加'}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="submenu-name">
              サブメニュー名 <span className="text-red-500">*</span>
            </Label>
            <Input
              id="submenu-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例: カット（ショート）"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="submenu-price">料金（円）</Label>
              <Input
                id="submenu-price"
                type="text"
                value={price}
                onChange={(e) => {
                  const rawValue = parsePrice(e.target.value);
                  if (rawValue === '' || /^\d+$/.test(rawValue)) {
                    setPrice(rawValue === '' ? '' : formatPrice(rawValue));
                  }
                }}
                onBlur={(e) => {
                  if (e.target.value) {
                    setPrice(formatPrice(e.target.value));
                  }
                }}
                placeholder="例: 5,000"
              />
              <p className="text-xs text-muted-foreground">
                カンマは自動で追加されます
              </p>
              <div className="flex items-center gap-2 mt-1">
                <input
                  type="checkbox"
                  id="submenu-hide-price"
                  checked={!!hidePrice}
                  onChange={(e) => setHidePrice(e.target.checked)}
                  className="h-4 w-4 rounded"
                />
                <label htmlFor="submenu-hide-price" className="text-xs text-muted-foreground">料金を非表示</label>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="submenu-duration">所要時間（分）</Label>
              <Input
                id="submenu-duration"
                type="number"
                value={duration}
                onChange={(e) => setDuration(e.target.value)}
                min="0"
              />
              <div className="flex items-center gap-2 mt-1">
                <input
                  type="checkbox"
                  id="submenu-hide-duration"
                  checked={!!hideDuration}
                  onChange={(e) => setHideDuration(e.target.checked)}
                  className="h-4 w-4 rounded"
                />
                <label htmlFor="submenu-hide-duration" className="text-xs text-muted-foreground">所要時間を非表示</label>
              </div>
            </div>
          </div>

          <PriceRangeFields
            price={price}
            priceMax={priceMax}
            priceLabel={priceLabel}
            onChange={(patch) => {
              if (patch.priceMax !== undefined) setPriceMax(patch.priceMax);
              if (patch.priceLabel !== undefined) setPriceLabel(patch.priceLabel);
            }}
            zeroText="¥0"
            hidePrice={hidePrice}
            theme={theme}
          />

          <OptionExtraMessageEditor
            targetLabel={name || 'このサブメニュー'}
            value={extraMessage}
            onChange={setExtraMessage}
            idPrefix="submenu-xm"
            theme={theme}
          />

          <div className="space-y-2">
            <Label htmlFor="submenu-description">説明（オプション）</Label>
            <Textarea
              id="submenu-description"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="サブメニューの詳細説明を入力してください"
            />
            <p className="text-xs text-muted-foreground">
              お客様に表示される説明文です
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="submenu-image">画像（オプション）</Label>
            <div className="space-y-3">
              {/* 画像URL入力 */}
              <div className="flex space-x-2">
                <Input
                  id="submenu-image"
                  type="url"
                  value={image}
                  onChange={(e) => setImage(e.target.value)}
                  placeholder="https://example.com/image.jpg"
                  className="flex-1"
                />
                <div className="relative">
                  <input
                    type="file"
                    ref={(el) => {
                      if (el && !el.dataset.submenuInitialized) {
                        el.dataset.submenuInitialized = 'true';
                        el.accept = 'image/*';
                        el.onchange = async (e) => {
                          const file = (e.target as HTMLInputElement).files?.[0];
                          if (file) {
                            setSelectedFile(file);
                            setCropperOpen(true);
                          }
                        };
                      }
                    }}
                    className="hidden"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={(e) => {
                      const input = (e.currentTarget.parentNode as HTMLElement).querySelector('input[type="file"]') as HTMLInputElement;
                      input?.click();
                    }}
                    disabled={uploading}
                  >
                    {uploading ? 'アップロード中...' : 'ファイル選択'}
                  </Button>
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                画像URLを直接入力するか、ファイルをアップロードしてください（最大5MB、JPEG/PNG/GIF/WebP対応）
              </p>
            </div>
            {image && (
              <div className="mt-3">
                <div className="flex items-center justify-between mb-2">
                  <p className="text-xs text-muted-foreground">プレビュー:</p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setImage('')}
                  >
                    削除
                  </Button>
                </div>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img 
                  src={image} 
                  alt="プレビュー" 
                  className="w-40 h-40 object-cover rounded-md border"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                  }}
                />
              </div>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            キャンセル
          </Button>
          <Button onClick={handleSave}>
            保存
          </Button>
        </DialogFooter>

      </DialogContent>

      <ImageCropperModal
        isOpen={cropperOpen}
        onClose={() => setCropperOpen(false)}
        onCropConfirm={async (blob: Blob) => {
          setUploading(true);
          try {
            const formData = new FormData();
            formData.append('file', blob, 'cropped-image.jpg');
            formData.append('storeId', form.store_id);
            formData.append('submenuId', subMenuItem?.id || `submenu_${Date.now()}`);
            // 古い画像URLがあれば送信（削除処理用）
            if (image) {
              formData.append('oldImageUrl', image);
            }
            
            const response = await fetchWithAuth('/api/upload/menu-image', {
              method: 'POST',
              body: formData,
            });
            
            if (response.ok) {
              const { url } = await response.json();
              setImage(url);
            } else {
              const error = await response.json();
              alert(`アップロードに失敗しました: ${error.error}`);
            }
          } catch (error) {
            console.error('Upload error:', error);
            alert('アップロードに失敗しました');
          } finally {
            setUploading(false);
          }
        }}
        imageFile={selectedFile!}
        theme={theme}
      />
    </Dialog>
  );
};

const MenuOptionModal: React.FC<MenuOptionModalProps> = ({
  isOpen,
  onClose,
  onSave,
  option,
  theme = 'dark',
  calendarSettings,
}) => {
  const themeClasses = getThemeClasses(theme);
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [duration, setDuration] = useState('');
  const [description, setDescription] = useState('');
  const [isDefault, setIsDefault] = useState(false);
  const [hidePrice, setHidePrice] = useState(false);
  const [hideDuration, setHideDuration] = useState(false);
  // 料金の幅（上限）と、料金の表示の自由入力（src/lib/price-range.ts）
  const [priceMax, setPriceMax] = useState('');
  const [priceLabel, setPriceLabel] = useState('');
  // 対応時間設定（曜日ごと）・予約フォームに表示する期間・予約できる日の期間（src/lib/menu-availability.ts）
  const [availability, setAvailability] = useState<MenuAvailabilityValue>(toMenuAvailabilityValue(null));
  const [availabilityError, setAvailabilityError] = useState<string | null>(null);
  // 同時刻に予約できる枠数（src/lib/menu-capacity.ts）
  const [capacity, setCapacity] = useState<MenuCapacityValue>(toMenuCapacityValue(null));
  const [additionalQuestions, setAdditionalQuestions] = useState<AdditionalQuestion[]>([]);
  const [extraMessage, setExtraMessage] = useState<OptionExtraMessage | undefined>(undefined);
  // オプションのオプション（このオプションを選んだときに、さらに選べる項目）
  const [subOptions, setSubOptions] = useState<SubOptionsEditorValue>(toSubOptionsEditorValue(null));

  React.useEffect(() => {
    setSubOptions(toSubOptionsEditorValue(option));
    setCapacity(toMenuCapacityValue(option));
    setAvailability(toMenuAvailabilityValue(option));
    setAvailabilityError(null);
    if (option) {
      setName(option.name);
      setPrice(formatPrice(option.price.toString()));
      setDuration(option.duration.toString());
      setDescription(option.description || '');
      setIsDefault(option.is_default || false);
      setHidePrice(option.hide_price || false);
      setPriceMax(option.price_max ? String(option.price_max) : '');
      setPriceLabel(option.price_label || '');
      setHideDuration(option.hide_duration || false);
      setAdditionalQuestions(option.additional_questions || []);
      setExtraMessage(option.extra_message);
    } else {
      setName('');
      setPrice('');
      setDuration('');
      setDescription('');
      setIsDefault(false);
      setHidePrice(false);
      setPriceMax('');
      setPriceLabel('');
      setHideDuration(false);
      setAdditionalQuestions([]);
      setExtraMessage(undefined);
    }
  }, [option]);

  const handleSave = () => {
    // 対応時間設定・期間の入力に不備があれば保存しない（欄の下に理由を出す）
    const availabilityProblem = validateMenuAvailability(availability);
    if (availabilityProblem) {
      setAvailabilityError(availabilityProblem);
      setTimeout(() => document.querySelector('[data-slot="menu-availability-error"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 0);
      return;
    }
    const newOption: MenuOption = {
      id: option?.id || `option_${Date.now()}`,
      name,
      price: parseInt(parsePrice(price)) || 0,
      duration: parseInt(duration) || 0,
      description: description || undefined,
      is_default: isDefault,
      // 「このメニューを選んだら必須」はメニュー編集のオプション一覧で切り替える（ここでは変えない）
      required: option?.required || undefined,
      hide_price: hidePrice || undefined,
      price_max: sanitizePriceMax(parsePrice(price), priceMax),
      price_label: normalizePriceLabel(priceLabel),
      hide_duration: hideDuration || undefined,
      ...menuAvailabilityFieldsToSave(availability),
      additional_questions: additionalQuestions.length > 0 ? additionalQuestions : undefined,
      extra_message: extraMessage,
      ...menuCapacityFieldsToSave(capacity, false),
      ...subOptionsFieldsToSave(subOptions)
    };
    onSave(newOption);
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div className={`fixed inset-0 flex items-center justify-center z-50 ${themeClasses.modalOverlay}`}>
      <div className={`rounded-lg shadow-xl max-w-md w-full mx-4 max-h-[90vh] overflow-y-auto ${themeClasses.modal}`}>
        <div className="p-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className={`text-lg font-semibold ${themeClasses.text.primary}`}>
              {option ? 'オプション編集' : '新規オプション追加'}
            </h3>
            <button
              onClick={onClose}
              className={themeClasses.text.tertiary}
            >
              <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          <div className="space-y-4">
            <div>
              <label className={`block text-sm ${themeClasses.label} mb-1`}>
                オプション名
              </label>
              <textarea
                rows={2}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={`w-full px-3 py-2 rounded-md ${themeClasses.textarea}`}
              />
              <p className={`text-xs ${themeClasses.text.tertiary} mt-1`}>Enterで改行できます。改行はフォームの表示にそのまま反映されます（LINE送信テキストでは1行になります）</p>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className={`block text-sm ${themeClasses.label} mb-1`}>
                  追加料金（円）
                </label>
                <input
                  type="text"
                  value={price}
                  onChange={(e) => {
                    const rawValue = parsePrice(e.target.value);
                    if (rawValue === '' || /^\d+$/.test(rawValue)) {
                      setPrice(rawValue === '' ? '' : formatPrice(rawValue));
                    }
                  }}
                  onBlur={(e) => {
                    if (e.target.value) {
                      setPrice(formatPrice(e.target.value));
                    }
                  }}
                  placeholder="例: 1,000"
                  className={`w-full px-3 py-2 rounded-md ${themeClasses.input}`}
                />
                <p className={`text-xs ${themeClasses.text.tertiary} mt-1`}>
                  カンマは自動で追加されます
                </p>
                <div className="flex items-center gap-2 mt-1">
                  <input
                    type="checkbox"
                    id="option-hide-price"
                    checked={!!hidePrice}
                    onChange={(e) => setHidePrice(e.target.checked)}
                    className="h-4 w-4 rounded"
                  />
                  <label htmlFor="option-hide-price" className={`text-xs ${themeClasses.text.tertiary}`}>料金を非表示</label>
                </div>
              </div>
              <div>
                <label className={`block text-sm ${themeClasses.label} mb-1`}>
                  追加時間（分）
                </label>
                <input
                  type="number"
                  value={duration}
                  onChange={(e) => setDuration(e.target.value)}
                  min="0"
                  className={`w-full px-3 py-2 rounded-md ${themeClasses.input}`}
                />
                <div className="flex items-center gap-2 mt-1">
                  <input
                    type="checkbox"
                    id="option-hide-duration"
                    checked={!!hideDuration}
                    onChange={(e) => setHideDuration(e.target.checked)}
                    className="h-4 w-4 rounded"
                  />
                  <label htmlFor="option-hide-duration" className={`text-xs ${themeClasses.text.tertiary}`}>所要時間を非表示</label>
                </div>
              </div>
            </div>

            <PriceRangeFields
              price={price}
              priceMax={priceMax}
              priceLabel={priceLabel}
              onChange={(patch) => {
                if (patch.priceMax !== undefined) setPriceMax(patch.priceMax);
                if (patch.priceLabel !== undefined) setPriceLabel(patch.priceLabel);
              }}
              plus
              zeroText="無料"
              hidePrice={hidePrice}
              theme={theme}
            />

            <div>
              <label className={`block text-sm ${themeClasses.label} mb-1`}>
                説明（オプション）
              </label>
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className={`w-full px-3 py-2 rounded-md ${themeClasses.textarea}`}
              />
              <p className={`text-xs ${themeClasses.text.tertiary} mt-1`}>予約フォームのオプション名の下に表示されます（改行もそのまま反映）</p>
            </div>

            <div className="flex items-center">
              <input
                type="checkbox"
                id="is_default"
                checked={isDefault}
                onChange={(e) => setIsDefault(e.target.checked)}
                className="h-4 w-4 text-[rgb(244,144,49)] focus:ring-[rgb(244,144,49)] rounded"
              />
              <label htmlFor="is_default" className={`ml-2 block text-sm ${themeClasses.label}`}>
                デフォルトで選択する
              </label>
            </div>

            {/* 送信時の追加メッセージ */}
            <OptionExtraMessageEditor
              targetLabel={name || 'このオプション'}
              value={extraMessage}
              onChange={setExtraMessage}
              idPrefix="option-xm"
              theme={theme}
            />

            {/* このオプションの対応時間設定（曜日ごと）・表示する期間・予約できる日の期間 */}
            <MenuAvailabilityEditor
              value={availability}
              onChange={(v) => { setAvailability(v); setAvailabilityError(null); }}
              kind="option"
              error={availabilityError}
              theme={theme}
              calendarSettings={calendarSettings ?? null}
            />

            {/* このオプションの枠数設定 */}
            <MenuCapacityEditor value={capacity} onChange={setCapacity} kind="option" theme={theme} />

            {/* オプションのオプション（このオプションを選んだときに、さらに選べる項目） */}
            <SubOptionsEditor value={subOptions} onChange={setSubOptions} theme={theme} />

            {/* 追加質問（このオプション選択時に表示される質問） */}
            <AdditionalQuestionsEditor
              questions={additionalQuestions}
              onChange={setAdditionalQuestions}
              theme={theme}
            />
          </div>

          <div className={`flex justify-end space-x-3 mt-6 pt-4 border-t ${themeClasses.divider}`}>
            <button
              onClick={onClose}
              className={`px-4 py-2 rounded-md ${themeClasses.button.secondary}`}
            >
              キャンセル
            </button>
            <button
              onClick={handleSave}
              className={`px-4 py-2 rounded-md ${themeClasses.button.primary}`}
            >
              保存
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

const MenuItemModal: React.FC<MenuItemModalProps> = ({
  isOpen,
  onClose,
  onSave,
  menuItem,
  categoryId,
  genderEnabled,
  theme = 'dark',
  form,
  asCategoryOption = false,
  onCopyOptions
}) => {
  const [name, setName] = useState('');
  // メニューオプションを別のメニューにコピー（src/lib/menu-option-copy.ts）
  const [copyOpen, setCopyOpen] = useState(false);
  const [copyTargets, setCopyTargets] = useState<string[]>([]);
  const [copyMode, setCopyMode] = useState<OptionCopyMode>('append');
  const [copyNote, setCopyNote] = useState<string | null>(null);
  // オプションのオプション（カテゴリー共通オプションとして編集しているときだけ使う）
  const [subOptions, setSubOptions] = useState<SubOptionsEditorValue>(toSubOptionsEditorValue(null));
  const [price, setPrice] = useState('');
  const [duration, setDuration] = useState('');
  const [description, setDescription] = useState('');
  const [image, setImage] = useState('');
  const [genderFilter, setGenderFilter] = useState<'male' | 'female' | 'both'>('both');
  const [options, setOptions] = useState<MenuOption[]>([]);
  // このメニューを選んだら、メニューオプションを 1 つ以上選ぶ（src/lib/required-options.ts）
  const [optionsRequired, setOptionsRequired] = useState(false);
  // このメニューのオプション欄の見出し（空 = 全体の見出し。src/lib/menu-headings.ts）
  const [optionsHeading, setOptionsHeading] = useState('');
  const [optionsHeadingOpen, setOptionsHeadingOpen] = useState(false);
  const [optionModalOpen, setOptionModalOpen] = useState(false);
  const [selectedOption, setSelectedOption] = useState<MenuOption | undefined>();
  const [hasSubmenu, setHasSubmenu] = useState(false);
  const [subMenuItems, setSubMenuItems] = useState<SubMenuItem[]>([]);
  const [subMenuModalOpen, setSubMenuModalOpen] = useState(false);
  const [selectedSubMenuItem, setSelectedSubMenuItem] = useState<SubMenuItem | undefined>();
  const [uploading, setUploading] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [cropperOpen, setCropperOpen] = useState(false);
  const [hidePrice, setHidePrice] = useState(false);
  const [hideDuration, setHideDuration] = useState(false);
  // 料金の幅（上限）と、料金の表示の自由入力（src/lib/price-range.ts）
  const [priceMax, setPriceMax] = useState('');
  const [priceLabel, setPriceLabel] = useState('');
  // 対応時間設定（曜日ごと）・予約フォームに表示する期間・予約できる日の期間（src/lib/menu-availability.ts）
  const [availability, setAvailability] = useState<MenuAvailabilityValue>(toMenuAvailabilityValue(null));
  const [availabilityError, setAvailabilityError] = useState<string | null>(null);
  // 同時刻に予約できる枠数（src/lib/menu-capacity.ts）
  const [capacity, setCapacity] = useState<MenuCapacityValue>(toMenuCapacityValue(null));
  const [additionalQuestions, setAdditionalQuestions] = useState<AdditionalQuestion[]>([]);
  const [extraMessage, setExtraMessage] = useState<OptionExtraMessage | undefined>(undefined);

  React.useEffect(() => {
    if (isOpen) {
      setCapacity(toMenuCapacityValue(menuItem));
      setAvailability(toMenuAvailabilityValue(menuItem));
      setAvailabilityError(null);
      if (menuItem) {
        setName(menuItem.name || '');
        setPrice(menuItem.price ? formatPrice(menuItem.price.toString()) : '');
        setDuration(menuItem.duration?.toString() || '');
        setDescription(menuItem.description || '');
        setImage(menuItem.image || '');
        setGenderFilter(menuItem.gender_filter || 'both');
        setOptions(menuItem.options || []);
        setOptionsRequired(menuItem.options_required === true);
        setOptionsHeading(menuItem.options_heading || '');
        setOptionsHeadingOpen(!!(menuItem.options_heading || '').trim());
        setHasSubmenu(menuItem.has_submenu || false);
        setSubMenuItems(menuItem.sub_menu_items || []);
        setHidePrice(menuItem.hide_price || false);
        setPriceMax(menuItem.price_max ? String(menuItem.price_max) : '');
        setPriceLabel(menuItem.price_label || '');
        setHideDuration(menuItem.hide_duration || false);
        setAdditionalQuestions(menuItem.additional_questions || []);
        setExtraMessage(menuItem.extra_message);
        setSubOptions(toSubOptionsEditorValue(menuItem));
      } else {
        setSubOptions(toSubOptionsEditorValue(null));
        setName('');
        setPrice('');
        setDuration('');
        setDescription('');
        setImage('');
        setGenderFilter('both');
        setOptions([]);
        setOptionsRequired(false);
        setOptionsHeading('');
        setOptionsHeadingOpen(false);
        setHasSubmenu(false);
        setSubMenuItems([]);
        setHidePrice(false);
      setPriceMax('');
      setPriceLabel('');
        setHideDuration(false);
        setAdditionalQuestions([]);
        setExtraMessage(undefined);
      }
    }
  }, [menuItem, isOpen]);

  const handleSave = () => {
    // 対応時間設定・期間の入力に不備があれば保存しない（欄の下に理由を出す）
    const availabilityProblem = validateMenuAvailability(availability);
    if (availabilityProblem) {
      setAvailabilityError(availabilityProblem);
      setTimeout(() => document.querySelector('[data-slot="menu-availability-error"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 0);
      return;
    }
    const newMenuItem: MenuItem = {
      id: menuItem?.id || `menu_${Date.now()}`,
      name,
      price: hasSubmenu ? undefined : (parseInt(parsePrice(price)) || 0),
      duration: hasSubmenu ? undefined : (parseInt(duration) || 0),
      description: description || undefined,
      image: image || undefined,
      category_id: categoryId,
      gender_filter: genderEnabled ? genderFilter : undefined,
      options: hasSubmenu ? undefined : (options.length > 0 ? options : undefined),
      options_required: !hasSubmenu && options.length > 0 && optionsRequired ? true : undefined,
      options_heading: !hasSubmenu && options.length > 0 ? normalizeOwnOptionsHeading(optionsHeading) : undefined,
      has_submenu: hasSubmenu,
      sub_menu_items: hasSubmenu ? subMenuItems : undefined,
      hide_price: hidePrice || undefined,
      price_max: sanitizePriceMax(parsePrice(price), priceMax),
      price_label: normalizePriceLabel(priceLabel),
      hide_duration: hideDuration || undefined,
      ...menuAvailabilityFieldsToSave(availability),
      additional_questions: additionalQuestions.length > 0 ? additionalQuestions : undefined,
      extra_message: extraMessage,
      ...menuCapacityFieldsToSave(capacity, !asCategoryOption),
      ...(asCategoryOption ? subOptionsFieldsToSave(subOptions) : {})
    };
    onSave(newMenuItem);
    onClose();
  };

  const handleAddSubMenuItem = () => {
    setSelectedSubMenuItem(undefined);
    setSubMenuModalOpen(true);
  };

  const handleEditSubMenuItem = (subMenuItem: SubMenuItem) => {
    setSelectedSubMenuItem(subMenuItem);
    setSubMenuModalOpen(true);
  };

  const handleSaveSubMenuItem = (subMenuItem: SubMenuItem) => {
    let updatedSubMenuItems: SubMenuItem[];
    if (selectedSubMenuItem?.id) {
      updatedSubMenuItems = subMenuItems.map(item => item.id === selectedSubMenuItem.id ? subMenuItem : item);
    } else {
      updatedSubMenuItems = [...subMenuItems, subMenuItem];
    }
    setSubMenuItems(updatedSubMenuItems);
    
    // 親MenuItemModalのプレビューをすぐに更新するために、onSaveを呼ぶ
    if (menuItem && hasSubmenu) {
      const updatedMenuItem: MenuItem = {
        ...menuItem,
        id: menuItem.id,
        name: menuItem.name,
        sub_menu_items: updatedSubMenuItems
      };
      onSave(updatedMenuItem);
    }
  };

  const handleDeleteSubMenuItem = (subMenuItemId: string) => {
    if (window.confirm('このサブメニューを削除しますか？')) {
      setSubMenuItems(prev => prev.filter(item => item.id !== subMenuItemId));
    }
  };

  const handleAddOption = () => {
    setSelectedOption(undefined);
    setOptionModalOpen(true);
  };

  const handleEditOption = (option: MenuOption) => {
    setSelectedOption(option);
    setOptionModalOpen(true);
  };

  const handleSaveOption = (option: MenuOption) => {
    if (selectedOption?.id) {
      setOptions(prev => prev.map(opt => opt.id === selectedOption.id ? option : opt));
    } else {
      setOptions(prev => [...prev, option]);
    }
  };

  const handleDeleteOption = (optionId: string) => {
    if (window.confirm('このオプションを削除しますか？')) {
      setOptions(prev => prev.filter(opt => opt.id !== optionId));
    }
  };

  // メニューオプションの並び替え（フォーム上の表示順に反映）
  const handleMoveOption = (optionId: string, direction: 'up' | 'down') => {
    setOptions(prev => {
      const next = [...prev];
      const index = next.findIndex(opt => opt.id === optionId);
      const target = direction === 'up' ? index - 1 : index + 1;
      if (index < 0 || target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  if (!isOpen) return null;

  const themeClasses = getThemeClasses(theme);

  // コピー先の候補（いまのメニュー構成から毎回作る = コピーのあとの個数もすぐ変わる）
  const copyGroups = onCopyOptions ? listOptionCopyTargets(form.config?.menu_structure?.categories || [], menuItem?.id) : [];
  const copySelectable = copyGroups.flatMap((g) => g.menus.filter((m) => !m.blocked));
  // 候補から消えたメニュー（削除された など）は、選んでいないものとして扱う
  const copyChosen = copyTargets.filter((id) => copySelectable.some((m) => m.id === id));
  const handleCopyOptions = () => {
    if (!onCopyOptions || options.length === 0 || copyChosen.length === 0) return;
    if (copyMode === 'replace') {
      const losing = copySelectable.filter((m) => copyChosen.includes(m.id) && m.option_count > 0);
      if (losing.length > 0 && !window.confirm(`選んだメニューのうち ${losing.length} つには、すでにオプションがあります。いまのオプションを消して、このメニューのオプションに置き換えますか？`)) return;
    }
    const results = onCopyOptions(options, copyChosen, copyMode);
    setCopyNote(describeOptionCopyResult(results, copyMode));
    setCopyTargets([]);
  };

  return (
    <>
      <div className={`fixed inset-0 flex items-center justify-center z-50 ${themeClasses.modalOverlay}`}>
        <div className={`${themeClasses.modal} rounded-lg shadow-xl max-w-2xl w-full mx-4 max-h-[90vh] overflow-y-auto`}>
          <div className="p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className={`text-lg font-semibold ${themeClasses.text.primary}`}>
                {menuItem ? 'メニュー編集' : '新規メニュー追加'}
              </h3>
              <button
                onClick={onClose}
                className={themeClasses.text.tertiary}
              >
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

                        <div className="space-y-6">
              {/* 基本情報 */}
              <div className="space-y-4">
                <h4 className={`text-md font-medium ${themeClasses.text.primary} border-b ${themeClasses.divider} pb-2`}>基本情報</h4>
                
                {/* サブメニューのOn/Offトグル */}
                <div className={`${themeClasses.card} p-4 rounded-md`}>
                  <div className="flex items-center">
                    <input
                      type="checkbox"
                      id="has_submenu"
                      checked={hasSubmenu}
                      onChange={(e) => setHasSubmenu(e.target.checked)}
                      className="h-4 w-4 text-[rgb(244,144,49)] focus:ring-[rgb(244,144,49)] rounded"
                    />
                    <label htmlFor="has_submenu" className={`ml-2 block text-sm ${themeClasses.label}`}>
                      サブメニューを使用する
                    </label>
                  </div>
                  <p className={`text-xs ${themeClasses.text.tertiary} mt-1`}>
                    有効にすると、このメニュー内に複数の選択肢を作成できます
                  </p>
                </div>
                
                <div>
                  <label className={`block text-sm ${themeClasses.label} mb-1`}>
                    メニュー名
                  </label>
                  <textarea
                    rows={2}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className={`w-full px-3 py-2 rounded-md ${themeClasses.textarea}`}
                  />
                  <p className={`text-xs ${themeClasses.text.tertiary} mt-1`}>Enterで改行できます。改行はフォームの表示にそのまま反映されます（LINE送信テキストでは1行になります）</p>
                </div>

                {!hasSubmenu && (
                  <>
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className={`block text-sm ${themeClasses.label} mb-1`}>
                          料金（円）
                        </label>
                        <input
                          type="text"
                          value={price}
                          onChange={(e) => {
                            const rawValue = parsePrice(e.target.value);
                            if (rawValue === '' || /^\d+$/.test(rawValue)) {
                              setPrice(rawValue === '' ? '' : formatPrice(rawValue));
                            }
                          }}
                          onBlur={(e) => {
                            if (e.target.value) {
                              setPrice(formatPrice(e.target.value));
                            }
                          }}
                          placeholder="例: 5,000"
                          className={`w-full px-3 py-2 rounded-md ${themeClasses.input}`}
                        />
                        <p className={`text-xs ${themeClasses.text.tertiary} mt-1`}>
                          カンマは自動で追加されます
                        </p>
                        <div className="flex items-center gap-2 mt-1">
                          <input
                            type="checkbox"
                            id="hide-price"
                            checked={!!hidePrice}
                            onChange={(e) => setHidePrice(e.target.checked)}
                            className="h-4 w-4 rounded"
                          />
                          <label htmlFor="hide-price" className={`text-xs ${themeClasses.text.tertiary}`}>料金を非表示</label>
                        </div>
                      </div>
                      <div>
                        <label className={`block text-sm ${themeClasses.label} mb-1`}>
                          所要時間（分）
                        </label>
                        <input
                          type="number"
                          value={duration}
                          onChange={(e) => setDuration(e.target.value)}
                          min="0"
                          className={`w-full px-3 py-2 rounded-md ${themeClasses.input}`}
                        />
                        <div className="flex items-center gap-2 mt-1">
                          <input
                            type="checkbox"
                            id="hide-duration"
                            checked={!!hideDuration}
                            onChange={(e) => setHideDuration(e.target.checked)}
                            className="h-4 w-4 rounded"
                          />
                          <label htmlFor="hide-duration" className={`text-xs ${themeClasses.text.tertiary}`}>所要時間を非表示</label>
                        </div>
                      </div>
                    </div>

                    <PriceRangeFields
                      price={price}
                      priceMax={priceMax}
                      priceLabel={priceLabel}
                      onChange={(patch) => {
                        if (patch.priceMax !== undefined) setPriceMax(patch.priceMax);
                        if (patch.priceLabel !== undefined) setPriceLabel(patch.priceLabel);
                      }}
                      plus={asCategoryOption}
                      hidePrice={hidePrice}
                      theme={theme}
                    />
                  </>
                )}

                <div>
                  <label className={`block text-sm ${themeClasses.label} mb-1`}>
                    説明（オプション）
                  </label>
                  <textarea
                    rows={3}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    className={`w-full px-3 py-2 rounded-md ${themeClasses.textarea}`}
                  />
                  <p className={`text-xs ${themeClasses.text.tertiary} mt-1`}>予約フォームのメニュー名の下に表示されます（改行もそのまま反映）</p>
                </div>

                {/* 画像 */}
                <div>
                  <label className={`block text-sm ${themeClasses.label} mb-1`}>
                    画像（オプション）
                  </label>
                  <div className="space-y-3">
                    {/* 画像URL入力 */}
                    <div className="flex space-x-2">
                      <input
                        type="url"
                        value={image}
                        onChange={(e) => setImage(e.target.value)}
                        placeholder="https://example.com/image.jpg"
                        className={`flex-1 px-3 py-2 rounded-md ${themeClasses.input}`}
                      />
                      <div className="relative">
                        <input
                          type="file"
                          ref={(el) => {
                            if (el && !el.dataset.menuInitialized) {
                              el.dataset.menuInitialized = 'true';
                              el.accept = 'image/*';
                              el.onchange = async (e) => {
                                const file = (e.target as HTMLInputElement).files?.[0];
                                if (file) {
                                  setSelectedFile(file);
                                  setCropperOpen(true);
                                }
                              };
                            }
                          }}
                          className="hidden"
                        />
                        <button
                          type="button"
                          onClick={(e) => {
                            const input = (e.currentTarget.parentNode as HTMLElement).querySelector('input[type="file"]') as HTMLInputElement;
                            input?.click();
                          }}
                          disabled={uploading}
                          className={`px-3 py-2 text-sm font-medium rounded-md transition-colors ${
                            uploading 
                              ? 'bg-gray-400 text-gray-600 cursor-not-allowed'
                              : `${themeClasses.button.secondary} hover:opacity-90`
                          }`}
                        >
                          {uploading ? 'アップロード中...' : 'ファイル選択'}
                        </button>
                      </div>
                    </div>
                    <p className={`text-xs ${themeClasses.text.tertiary}`}>
                      画像URLを直接入力するか、ファイルをアップロードしてください（最大5MB、JPEG/PNG/GIF/WebP対応）
                    </p>
                  </div>
                  {image && (
                    <div className="mt-3">
                      <div className="flex items-center justify-between mb-2">
                        <p className={`text-xs ${themeClasses.text.secondary}`}>プレビュー:</p>
                        <button
                          type="button"
                          onClick={() => setImage('')}
                          className={`text-xs ${themeClasses.button.delete} px-2 py-1 rounded`}
                        >
                          削除
                        </button>
                      </div>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img 
                        src={image} 
                        alt="プレビュー" 
                        className="w-32 h-32 object-cover rounded-md border"
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                        }}
                      />
                    </div>
                  )}
                </div>

                {/* 性別フィルター */}
                {genderEnabled && (
                  <div className={`p-3 rounded-md ${themeClasses.highlight}`}>
                    <label className={`block text-sm ${themeClasses.label} mb-2`}>
                      🧑‍🤝‍🧑 性別フィルター
                    </label>
                    <p className={`text-xs ${themeClasses.text.secondary} mb-3`}>
                      このメニューを表示する対象を選択してください
                    </p>
                    <select
                      value={genderFilter}
                      onChange={(e) => setGenderFilter(e.target.value as 'male' | 'female' | 'both')}
                      className={`w-full px-3 py-2 rounded-md ${themeClasses.select}`}
                    >
                      <option value="both">👫 全員に表示（デフォルト）</option>
                      <option value="male">👨 男性にのみ表示</option>
                      <option value="female">👩 女性にのみ表示</option>
                    </select>
                  </div>
                )}
              </div>

              {/* サブメニュー管理 */}
              {hasSubmenu && (
                <div className="space-y-4">
                  <h4 className={`text-md font-medium ${themeClasses.text.primary} border-b ${themeClasses.divider} pb-2`}>サブメニュー管理</h4>
                  
                  <div className="flex items-center justify-between">
                    <p className={`text-sm ${themeClasses.text.secondary}`}>
                      サブメニューを使用する場合、料金と時間はサブメニューで設定します
                    </p>
                    <button
                      onClick={handleAddSubMenuItem}
                      className={`px-3 py-1 text-sm rounded-md ${themeClasses.button.primary}`}
                    >
                      サブメニュー追加
                    </button>
                  </div>

                  {subMenuItems.length === 0 ? (
                    <p className={`text-sm py-4 text-center rounded-md ${themeClasses.emptyState}`}>
                      まだサブメニューがありません
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {subMenuItems.map((subMenuItem, index) => (
                        <div key={subMenuItem.id || `submenu-${index}`} className={`flex items-center justify-between p-3 rounded-md ${themeClasses.card}`}>
                          <div className="flex-1">
                            <h5 className={`font-medium ${themeClasses.text.primary}`}>{subMenuItem.name}</h5>
                            <p className={`text-sm ${themeClasses.text.secondary}`}>
                              ¥{subMenuItem.price.toLocaleString()} • {subMenuItem.duration}分
                            </p>
                            {subMenuItem.description && (
                              <p className={`text-xs ${themeClasses.text.tertiary} mt-1`}>{subMenuItem.description}</p>
                            )}
                          </div>
                          <div className="flex space-x-2">
                            <button
                              onClick={() => handleEditSubMenuItem(subMenuItem)}
                              className={`p-1 rounded ${themeClasses.button.edit}`}
                            >
                              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                              </svg>
                            </button>
                            <button
                              onClick={() => handleDeleteSubMenuItem(subMenuItem.id)}
                              className={`p-1 rounded ${themeClasses.button.delete}`}
                            >
                              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                              </svg>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}


            {/* 送信時の追加メッセージ */}
            <OptionExtraMessageEditor
              targetLabel={name || 'このメニュー'}
              value={extraMessage}
              onChange={setExtraMessage}
              idPrefix="menu-xm"
              theme={theme}
            />

            {/* このメニューの対応時間設定（曜日ごと）・表示する期間・予約できる日の期間 */}
            <MenuAvailabilityEditor
              value={availability}
              onChange={(v) => { setAvailability(v); setAvailabilityError(null); }}
              kind={asCategoryOption ? 'option' : 'menu'}
              error={availabilityError}
              theme={theme}
              calendarSettings={form.config?.calendar_settings ?? null}
            />

            {/* このメニュー（カテゴリー共通オプション）の枠数設定 */}
            <MenuCapacityEditor value={capacity} onChange={setCapacity} kind={asCategoryOption ? 'option' : 'menu'} theme={theme} />

              {/* オプション設定 */}
              {!hasSubmenu && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h4 className={`text-md font-medium ${themeClasses.text.primary} border-b ${themeClasses.divider} pb-2 flex-1`}>
                    メニューオプション
                  </h4>
                  {onCopyOptions && !asCategoryOption && (
                    <button
                      type="button"
                      onClick={() => { setCopyOpen(v => !v); setCopyNote(null); }}
                      className={`mr-2 px-3 py-1 text-sm rounded-md ${copyOpen ? themeClasses.button.primary : themeClasses.button.secondary}`}
                      data-slot="menu-options-copy-button"
                    >
                      別のメニューにコピー
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setOptionsHeadingOpen(v => !v)}
                    className={`mr-2 px-3 py-1 text-sm rounded-md ${optionsHeadingOpen ? themeClasses.button.primary : themeClasses.button.secondary}`}
                    data-slot="menu-options-heading-button"
                  >
                    見出しを変更
                  </button>
                  <button
                    onClick={handleAddOption}
                    className={`px-3 py-1 text-sm rounded-md ${themeClasses.button.primary}`}
                  >
                    オプション追加
                  </button>
                </div>

                {copyOpen && onCopyOptions && !asCategoryOption && (
                  <div className={`rounded-md p-3 space-y-3 ${themeClasses.card}`} data-slot="menu-options-copy">
                    <p className={`text-xs ${themeClasses.text.secondary}`}>
                      このメニューのオプション（下の一覧に出ているもの。{options.length} 個）を、選んだメニューにコピーします。料金・所要時間・オプションのオプション・追加質問などの設定もそのままコピーします。コピーしたあとは別々のオプションになるので、片方を変えても、もう片方は変わりません。
                    </p>
                    {options.length === 0 ? (
                      <p className={`text-sm ${themeClasses.text.secondary}`}>このメニューには、まだオプションがありません。</p>
                    ) : copyGroups.length === 0 ? (
                      <p className={`text-sm ${themeClasses.text.secondary}`}>コピー先にできるメニューが、ほかにありません。</p>
                    ) : (
                      <>
                        <div className="flex items-center gap-3 text-xs">
                          <span className={themeClasses.text.secondary}>コピー先のメニュー</span>
                          <button type="button" className="underline" onClick={() => setCopyTargets(copySelectable.map((m) => m.id))}>すべて選ぶ</button>
                          <button type="button" className="underline" onClick={() => setCopyTargets([])}>選択を外す</button>
                        </div>
                        <div className="max-h-56 overflow-y-auto space-y-2" data-slot="menu-options-copy-targets">
                          {copyGroups.map((g) => (
                            <div key={g.category_id}>
                              <p className={`text-xs font-medium ${themeClasses.text.tertiary}`}>{g.category_name}</p>
                              {g.menus.map((m) => (
                                <label key={m.id} className={`flex items-center gap-2 py-0.5 text-sm ${m.blocked ? 'opacity-50' : ''} ${themeClasses.label}`} title={m.blocked || undefined}>
                                  <input
                                    type="checkbox"
                                    className="h-4 w-4 rounded"
                                    disabled={!!m.blocked}
                                    checked={copyChosen.includes(m.id)}
                                    onChange={(e) => { setCopyNote(null); setCopyTargets(prev => e.target.checked ? [...prev.filter((id) => id !== m.id), m.id] : prev.filter((id) => id !== m.id)); }}
                                  />
                                  <span>{m.name}</span>
                                  <span className={`text-xs ${themeClasses.text.tertiary}`}>
                                    {m.blocked ? '（サブメニューのあるメニューにはコピーできません）' : `（いまのオプション ${m.option_count} 個）`}
                                  </span>
                                </label>
                              ))}
                            </div>
                          ))}
                        </div>
                        <div className="space-y-1 text-sm">
                          <label className={`flex items-start gap-2 ${themeClasses.label}`}>
                            <input type="radio" name="menu-options-copy-mode" className="mt-1" checked={copyMode === 'append'} onChange={() => setCopyMode('append')} />
                            <span>コピー先のオプションに足す<span className={`block text-xs ${themeClasses.text.tertiary}`}>いまのオプションは残します。同じ名前のオプションがすでにあるときは、そのオプションは足しません。</span></span>
                          </label>
                          <label className={`flex items-start gap-2 ${themeClasses.label}`}>
                            <input type="radio" name="menu-options-copy-mode" className="mt-1" checked={copyMode === 'replace'} onChange={() => setCopyMode('replace')} />
                            <span>コピー先のオプションを置き換える<span className={`block text-xs ${themeClasses.text.tertiary}`}>コピー先のいまのオプションを消して、このメニューと同じオプションにします。</span></span>
                          </label>
                        </div>
                        <div className="flex flex-wrap items-center gap-3">
                          <button
                            type="button"
                            onClick={handleCopyOptions}
                            disabled={copyChosen.length === 0}
                            className={`px-3 py-1 text-sm rounded-md ${themeClasses.button.primary} disabled:opacity-40 disabled:cursor-not-allowed`}
                            data-slot="menu-options-copy-run"
                          >
                            {copyChosen.length > 0 ? `${copyChosen.length} つのメニューにコピーする` : 'コピー先を選んでください'}
                          </button>
                          <span className={`text-xs ${themeClasses.text.tertiary}`}>コピーはすぐに行われます（このメニューの編集を「キャンセル」しても、コピーは元に戻りません）。</span>
                        </div>
                      </>
                    )}
                    {copyNote && <p className="rounded bg-green-50 px-3 py-2 text-sm text-green-800" data-slot="menu-options-copy-note">{copyNote}</p>}
                    <p className={`text-xs ${themeClasses.text.tertiary}`}>
                      コピーするのはオプションだけです（「オプションを 1 つ以上選ぶ（必須）」と、オプション欄の見出しはコピーしません）。予約フォームに出すには、フォームの「更新」が必要です。
                    </p>
                  </div>
                )}

                {optionsHeadingOpen && (
                  <div className={`rounded-md p-3 ${themeClasses.card}`} data-slot="menu-options-heading">
                    <label className={`block text-xs ${themeClasses.text.secondary} mb-1`}>
                      このメニューのオプション欄の見出し（予約フォームで、オプションの一覧の上に出る文言）
                    </label>
                    <input
                      type="text"
                      value={optionsHeading}
                      maxLength={MENU_HEADING_MAX}
                      onChange={(e) => setOptionsHeading(e.target.value)}
                      placeholder="例: オプションをつけたい場合はお選びください"
                      className={`w-full px-3 py-2 rounded-md ${themeClasses.input}`}
                    />
                    <p className={`text-xs ${themeClasses.text.tertiary} mt-1`}>
                      空のときは、フォーム全体の見出し（「見出しの文言を変更」で決めた文言。既定は「{DEFAULT_OPTIONS_HEADING}」）を使います。{MENU_HEADING_MAX} 文字まで。
                    </p>
                  </div>
                )}

                {options.length === 0 ? (
                  <p className={`text-sm py-4 text-center rounded-md ${themeClasses.emptyState}`}>
                    まだオプションがありません
                  </p>
                ) : (
                  <div className="space-y-2">
                    <label className={`flex items-start gap-2 rounded-md p-3 text-sm ${themeClasses.card} ${themeClasses.label}`} data-slot="options-required">
                      <input
                        type="checkbox"
                        checked={optionsRequired}
                        onChange={(e) => setOptionsRequired(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded"
                      />
                      <span>
                        このメニューが選択されているときは、オプションを 1 つ以上選ぶ（必須）
                        <span className={`block text-xs ${themeClasses.text.tertiary}`}>
                          どのオプションも選ばずに送信すると、案内を出して止めます。特定のオプションを必ず選ばせたいときは、下の各オプションのチェックを使います。
                        </span>
                      </span>
                    </label>
                    {options.map((option, optionIndex) => (
                      <div key={option.id} className={`flex items-center justify-between p-3 rounded-md ${themeClasses.card}`}>
                        <div className="flex-1">
                          <div className="flex items-center space-x-2">
                            <h5 className={`font-medium ${themeClasses.text.primary}`}>{option.name}</h5>
                            {option.is_default && (
                              <span className={themeClasses.badge.cyan}>
                                デフォルト
                              </span>
                            )}
                            {option.required === true && (
                              <span className="rounded bg-red-100 px-2 py-0.5 text-xs text-red-700">必須</span>
                            )}
                          </div>
                          <p className={`text-sm ${themeClasses.text.secondary}`}>
                            {itemPriceText({ ...option, hide_price: false }, { plus: true, zeroText: '+¥0' })} • +{option.duration}分
                          </p>
                          <label className={`mt-1 flex items-center gap-2 text-xs ${themeClasses.text.secondary}`} data-slot="option-required">
                            <input
                              type="checkbox"
                              checked={option.required === true}
                              onChange={(e) => setOptions(prev => prev.map(o => o.id === option.id ? { ...o, required: e.target.checked || undefined } : o))}
                              className="h-4 w-4 rounded"
                            />
                            このメニューが選択されているときは、このオプション必須
                          </label>
                        </div>
                        <div className="flex space-x-2">
                          <button
                            onClick={() => handleMoveOption(option.id, 'up')}
                            disabled={optionIndex === 0}
                            title="上へ移動"
                            className={`p-1 rounded ${theme === 'light' ? 'text-gray-500 hover:text-gray-700 hover:bg-gray-100' : 'text-gray-400 hover:text-gray-200 hover:bg-gray-700'} disabled:opacity-30 disabled:cursor-not-allowed`}
                          >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" />
                            </svg>
                          </button>
                          <button
                            onClick={() => handleMoveOption(option.id, 'down')}
                            disabled={optionIndex === options.length - 1}
                            title="下へ移動"
                            className={`p-1 rounded ${theme === 'light' ? 'text-gray-500 hover:text-gray-700 hover:bg-gray-100' : 'text-gray-400 hover:text-gray-200 hover:bg-gray-700'} disabled:opacity-30 disabled:cursor-not-allowed`}
                          >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                            </svg>
                          </button>
                          <button
                            onClick={() => handleEditOption(option)}
                            className={`p-1 rounded ${themeClasses.button.edit}`}
                          >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                            </svg>
                          </button>
                          <button
                            onClick={() => handleDeleteOption(option.id)}
                            className={`p-1 rounded ${themeClasses.button.delete}`}
                          >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                            </svg>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              )}

              {/* オプションのオプション（カテゴリー共通オプションを選んだときに、さらに選べる項目） */}
              {asCategoryOption && <SubOptionsEditor value={subOptions} onChange={setSubOptions} theme={theme} />}

              {/* 追加質問（このメニュー選択時に表示される質問） */}
              <AdditionalQuestionsEditor
                questions={additionalQuestions}
                onChange={setAdditionalQuestions}
                theme={theme}
              />
            </div>

            <div className={`flex justify-end space-x-3 mt-6 pt-4 border-t ${themeClasses.divider}`}>
              <button
                onClick={onClose}
                className={`px-4 py-2 rounded-md ${themeClasses.button.secondary}`}
              >
                キャンセル
              </button>
              <button
                onClick={handleSave}
                className={`px-4 py-2 rounded-md ${themeClasses.button.primary}`}
              >
                保存
              </button>
            </div>
          </div>
        </div>
      </div>

      <MenuOptionModal
        isOpen={optionModalOpen}
        onClose={() => setOptionModalOpen(false)}
        onSave={handleSaveOption}
        option={selectedOption}
        theme={theme}
        calendarSettings={form.config?.calendar_settings ?? null}
      />

      <SubMenuItemModal
        isOpen={subMenuModalOpen}
        onClose={() => setSubMenuModalOpen(false)}
        onSave={handleSaveSubMenuItem}
        subMenuItem={selectedSubMenuItem}
        theme={theme}
        form={form}
      />

      <ImageCropperModal
        isOpen={cropperOpen}
        onClose={() => setCropperOpen(false)}
        onCropConfirm={async (blob: Blob) => {
          setUploading(true);
          try {
            const formData = new FormData();
            formData.append('file', blob, 'cropped-image.jpg');
            formData.append('storeId', form.store_id);
            formData.append('menuId', menuItem?.id || `menu_${Date.now()}`);
            // 古い画像URLがあれば送信（削除処理用）
            if (image) {
              formData.append('oldImageUrl', image);
            }
            
            const response = await fetchWithAuth('/api/upload/menu-image', {
              method: 'POST',
              body: formData,
            });
            
            if (response.ok) {
              const { url } = await response.json();
              setImage(url);
            } else {
              const error = await response.json();
              alert(`アップロードに失敗しました: ${error.error}`);
            }
          } catch (error) {
            console.error('Upload error:', error);
            alert('アップロードに失敗しました');
          } finally {
            setUploading(false);
          }
        }}
        imageFile={selectedFile!}
        theme={theme}
      />
    </>
  );
};

const MenuStructureEditor: React.FC<MenuStructureEditorProps> = ({ form, onUpdate, theme = 'dark' }) => {
  const themeClasses = getThemeClasses(theme);

  // 「現在のメニュー情報コピー」: 押したあと少しのあいだ、ボタンの文言で結果を知らせる
  const [menuInfoCopyState, setMenuInfoCopyState] = useState<'idle' | 'copied' | 'empty' | 'failed'>('idle');

  // カテゴリー管理
  const [categories, setCategories] = useState<MenuCategory[]>(() => {
    const cats = form.config?.menu_structure?.categories;
    if (cats && Array.isArray(cats) && cats.length > 0) return cats;
    return [{ id: 'default', name: 'メニュー', display_name: 'メニュー', menus: [], options: [], selection_mode: 'single', gender_condition: 'all' }];
  });
  const [openCategories, setOpenCategories] = useState<Set<string>>(
    new Set([form.config?.menu_structure?.categories?.[0]?.id || 'default'])
  );

  // カテゴリーモーダル
  const [categoryModalOpen, setCategoryModalOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<MenuCategory | null>(null);
  const [catName, setCatName] = useState('');
  const [catDisplayName, setCatDisplayName] = useState('');
  const [catImage, setCatImage] = useState('');
  const [catImageUploading, setCatImageUploading] = useState(false);

  // メニューモーダル
  const [menuModalOpen, setMenuModalOpen] = useState(false);
  const [selectedMenuItem, setSelectedMenuItem] = useState<MenuItem | undefined>();
  const [activeMenuCategoryId, setActiveMenuCategoryId] = useState<string>('');

  // カテゴリーオプションモーダル（MenuItemModalを流用）
  const [catOptModalOpen, setCatOptModalOpen] = useState(false);
  const [editingCatOpt, setEditingCatOpt] = useState<MenuItem | undefined>();
  const [activeCatOptCategoryId, setActiveCatOptCategoryId] = useState<string>('');

  // カテゴリー共通オプションを別カテゴリーへコピーするモーダル
  const [copyOptsModalOpen, setCopyOptsModalOpen] = useState(false);
  const [copyOptsSourceCategoryId, setCopyOptsSourceCategoryId] = useState<string>('');
  const [copyOptsTargetIds, setCopyOptsTargetIds] = useState<Set<string>>(new Set());

  const updateCategories = (updated: MenuCategory[]) => {
    setCategories(updated);
    onUpdate({
      ...form,
      config: {
        ...form.config,
        menu_structure: {
          ...form.config?.menu_structure,
          categories: updated,
          structure_type: 'category_based'
        }
      }
    });
  };

  // カテゴリーごとのテキスト・画像ブロック（メニュー欄 / 共通オプション欄）
  // カテゴリー共通オプション欄の見出し（カテゴリーごと。空 = 全体の見出し）
  const [catHeadingOpenIds, setCatHeadingOpenIds] = useState<string[]>([]);
  const updateCategoryOptionsHeading = (categoryId: string, value: string) => {
    updateCategories(categories.map((c) => (c.id === categoryId ? { ...c, options_heading: value.slice(0, MENU_HEADING_MAX) || undefined } : c)));
  };

  const updateCategoryContentBlocks = (categoryId: string, blocks: CategoryContentBlock[]) => {
    updateCategories(categories.map((c) => (c.id === categoryId ? { ...c, content_blocks: blocks } : c)));
  };

  const toggleCategory = (id: string) => {
    setOpenCategories(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  // カテゴリーCRUD
  // いまの画面の内容（保存していない変更を含む）から、メニューの一覧の文章を作ってコピーする
  const handleCopyMenuInfo = async () => {
    const text = buildMenuInfoText({ formName: getReservationFormName(form, ''), categories });
    let result: 'copied' | 'empty' | 'failed' = text ? 'copied' : 'empty';
    if (text) {
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        // クリップボードの API が使えない環境（http・古いブラウザ）では、見えない入力欄を使ってコピーする
        try {
          const area = document.createElement('textarea');
          area.value = text;
          area.style.position = 'fixed';
          area.style.opacity = '0';
          document.body.appendChild(area);
          area.select();
          const ok = document.execCommand('copy');
          document.body.removeChild(area);
          if (!ok) result = 'failed';
        } catch {
          result = 'failed';
        }
      }
    }
    setMenuInfoCopyState(result);
    window.setTimeout(() => setMenuInfoCopyState('idle'), 2500);
  };

  const handleOpenAddCategory = () => {
    setEditingCategory(null);
    setCatName('');
    setCatDisplayName('');
    setCatImage('');
    setCategoryModalOpen(true);
  };
  const handleOpenEditCategory = (cat: MenuCategory) => {
    setEditingCategory(cat);
    setCatName(cat.name);
    setCatDisplayName(cat.display_name || cat.name);
    setCatImage(cat.image || '');
    setCategoryModalOpen(true);
  };
  const handleSaveCategory = () => {
    const name = catName.trim() || 'カテゴリー';
    const displayName = catDisplayName.trim() || name;
    if (editingCategory) {
      updateCategories(categories.map(c => c.id === editingCategory.id ? { ...c, name, display_name: displayName, image: catImage || undefined } : c));
    } else {
      const newCat: MenuCategory = { id: `cat_${Date.now()}`, name, display_name: displayName, image: catImage || undefined, menus: [], options: [], selection_mode: 'single', gender_condition: 'all' };
      updateCategories([...categories, newCat]);
      setOpenCategories(prev => new Set([...prev, newCat.id]));
    }
    setCategoryModalOpen(false);
  };

  // カテゴリー画像のアップロード（メニュー画像と同じアップロード API を使用）
  const handleCategoryImageUpload = async (file: File) => {
    setCatImageUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file, file.name);
      formData.append('storeId', form.store_id);
      formData.append('menuId', `category_${editingCategory?.id || Date.now()}`);
      if (catImage) formData.append('oldImageUrl', catImage);
      const response = await fetchWithAuth('/api/upload/menu-image', { method: 'POST', body: formData });
      if (response.ok) {
        const { url } = await response.json();
        setCatImage(url);
      } else {
        const error = await response.json().catch(() => ({}));
        alert(`アップロードに失敗しました: ${error.error || ''}`);
      }
    } catch (e) {
      console.error('Category image upload error:', e);
      alert('アップロードに失敗しました');
    } finally {
      setCatImageUploading(false);
    }
  };
  // カテゴリーの並び替え（上下ボタン / ドラッグ&ドロップ）。配列順 = 予約フォーム上の表示順
  // メニュー / カテゴリー共通オプションのドラッグ&ドロップ並び替え（同一カテゴリー内のみ）
  const [dragMenuInfo, setDragMenuInfo] = useState<{ catId: string; index: number } | null>(null);
  const [dragOverMenuInfo, setDragOverMenuInfo] = useState<{ catId: string; index: number } | null>(null);
  const handleMenuRowDrop = (catId: string, dropIndex: number) => {
    if (dragMenuInfo && dragMenuInfo.catId === catId && dragMenuInfo.index !== dropIndex) {
      updateCategories(categories.map(c => {
        if (c.id !== catId) return c;
        const menus = [...c.menus];
        const [moved] = menus.splice(dragMenuInfo.index, 1);
        menus.splice(dropIndex, 0, moved);
        return { ...c, menus };
      }));
    }
    setDragMenuInfo(null);
    setDragOverMenuInfo(null);
  };

  const [dragCatOptInfo, setDragCatOptInfo] = useState<{ catId: string; index: number } | null>(null);
  const [dragOverCatOptInfo, setDragOverCatOptInfo] = useState<{ catId: string; index: number } | null>(null);
  const handleCatOptRowDrop = (catId: string, dropIndex: number) => {
    if (dragCatOptInfo && dragCatOptInfo.catId === catId && dragCatOptInfo.index !== dropIndex) {
      updateCategories(categories.map(c => {
        if (c.id !== catId) return c;
        const options = [...(c.options || [])];
        const [moved] = options.splice(dragCatOptInfo.index, 1);
        options.splice(dropIndex, 0, moved);
        return { ...c, options };
      }));
    }
    setDragCatOptInfo(null);
    setDragOverCatOptInfo(null);
  };

  const moveCategory = (index: number, direction: 'up' | 'down') => {
    const next = [...categories];
    const target = direction === 'up' ? index - 1 : index + 1;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    updateCategories(next);
  };

  const [dragCategoryIndex, setDragCategoryIndex] = useState<number | null>(null);
  const [dragOverCategoryIndex, setDragOverCategoryIndex] = useState<number | null>(null);
  const handleCategoryDrop = (dropIndex: number) => {
    if (dragCategoryIndex === null || dragCategoryIndex === dropIndex) {
      setDragCategoryIndex(null);
      setDragOverCategoryIndex(null);
      return;
    }
    const next = [...categories];
    const [moved] = next.splice(dragCategoryIndex, 1);
    next.splice(dropIndex, 0, moved);
    updateCategories(next);
    setDragCategoryIndex(null);
    setDragOverCategoryIndex(null);
  };

  // カテゴリーの複製（メニュー・オプション・サブメニューごと。IDはすべて新規発行）
  const duplicateCategory = (index: number) => {
    const src = categories[index];
    if (!src) return;
    const newId = (prefix: string) => `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const newCatId = newId('cat');
    const cloneMenuItem = (m: MenuItem): MenuItem => ({
      ...m,
      id: newId('menu'),
      category_id: newCatId,
      options: m.options ? m.options.map((op) => ({ ...op, id: newId('option') })) : undefined,
      sub_menu_items: m.sub_menu_items ? m.sub_menu_items.map((sm) => ({ ...sm, id: newId('submenu') })) : undefined,
    });
    const copy: MenuCategory = {
      ...src,
      id: newCatId,
      name: `${src.name}のコピー`,
      display_name: src.display_name && src.display_name !== src.name
        ? `${src.display_name}のコピー`
        : `${src.name}のコピー`,
      menus: (src.menus || []).map(cloneMenuItem),
      options: (src.options || []).map(cloneMenuItem),
    };
    const next = [...categories];
    next.splice(index + 1, 0, copy);
    updateCategories(next);
    setOpenCategories(prev => new Set([...prev, copy.id]));
  };

  const handleDeleteCategory = (id: string) => {
    if (categories.length <= 1) { alert('カテゴリーは最低1つ必要です'); return; }
    if (window.confirm('このカテゴリーとその中のメニュー・オプションをすべて削除しますか？')) {
      updateCategories(categories.filter(c => c.id !== id));
    }
  };

  // メニューCRUD
  const handleAddMenuItem = (categoryId: string) => {
    setActiveMenuCategoryId(categoryId);
    setSelectedMenuItem(undefined);
    setMenuModalOpen(true);
  };
  const handleEditMenuItem = (categoryId: string, menu: MenuItem) => {
    setActiveMenuCategoryId(categoryId);
    setSelectedMenuItem(menu);
    setMenuModalOpen(true);
  };
  const handleSaveMenuItem = (menuItem: MenuItem) => {
    updateCategories(categories.map(c => {
      if (c.id !== activeMenuCategoryId) return c;
      const menus = selectedMenuItem?.id
        ? c.menus.map(m => m.id === selectedMenuItem.id ? menuItem : m)
        : [...c.menus, menuItem];
      return { ...c, menus };
    }));
  };
  // メニューオプションを別のメニューにコピー（コピー先だけを書き換える。開いているメニュー自身は変えない）
  const handleCopyMenuOptions = (options: MenuOption[], targetMenuIds: string[], mode: OptionCopyMode) => {
    const copied = copyOptionsToMenus(categories, options, targetMenuIds, mode, { sourceMenuId: selectedMenuItem?.id });
    if (copied.results.length > 0) updateCategories(copied.categories);
    return copied.results;
  };
  const handleDeleteMenuItem = (categoryId: string, menuId: string) => {
    if (window.confirm('このメニューを削除しますか？')) {
      updateCategories(categories.map(c => c.id === categoryId ? { ...c, menus: c.menus.filter(m => m.id !== menuId) } : c));
    }
  };

  // メニューの並び替え（フォーム上の表示順に反映）
  const handleMoveMenuItem = (categoryId: string, menuId: string, direction: 'up' | 'down') => {
    updateCategories(categories.map(c => {
      if (c.id !== categoryId) return c;
      const menus = [...c.menus];
      const index = menus.findIndex(m => m.id === menuId);
      const target = direction === 'up' ? index - 1 : index + 1;
      if (index < 0 || target < 0 || target >= menus.length) return c;
      [menus[index], menus[target]] = [menus[target], menus[index]];
      return { ...c, menus };
    }));
  };

  // カテゴリー共通オプションの並び替え（フォーム上の表示順に反映）
  const handleMoveCatOpt = (categoryId: string, optId: string, direction: 'up' | 'down') => {
    updateCategories(categories.map(c => {
      if (c.id !== categoryId) return c;
      const options = [...(c.options || [])];
      const index = options.findIndex(o => o.id === optId);
      const target = direction === 'up' ? index - 1 : index + 1;
      if (index < 0 || target < 0 || target >= options.length) return c;
      [options[index], options[target]] = [options[target], options[index]];
      return { ...c, options };
    }));
  };

  // カテゴリーオプションCRUD
  const handleAddCatOpt = (categoryId: string) => {
    setActiveCatOptCategoryId(categoryId);
    setEditingCatOpt(undefined);
    setCatOptModalOpen(true);
  };
  const handleEditCatOpt = (categoryId: string, opt: MenuItem) => {
    setActiveCatOptCategoryId(categoryId);
    setEditingCatOpt(opt);
    setCatOptModalOpen(true);
  };
  const handleSaveCatOpt = (opt: MenuItem) => {
    updateCategories(categories.map(c => {
      if (c.id !== activeCatOptCategoryId) return c;
      const options = editingCatOpt?.id
        ? (c.options || []).map(o => o.id === editingCatOpt.id ? opt : o)
        : [...(c.options || []), opt];
      return { ...c, options };
    }));
  };
  const handleDeleteCatOpt = (categoryId: string, optId: string) => {
    if (window.confirm('このオプションを削除しますか？')) {
      updateCategories(categories.map(c => c.id === categoryId ? { ...c, options: (c.options || []).filter(o => o.id !== optId) } : c));
    }
  };

  // カテゴリー共通オプションを別カテゴリーへコピー
  const handleOpenCopyOpts = (sourceCategoryId: string) => {
    setCopyOptsSourceCategoryId(sourceCategoryId);
    setCopyOptsTargetIds(new Set());
    setCopyOptsModalOpen(true);
  };
  const handleToggleCopyOptsTarget = (catId: string) => {
    setCopyOptsTargetIds(prev => {
      const next = new Set(prev);
      if (next.has(catId)) next.delete(catId); else next.add(catId);
      return next;
    });
  };
  const handlePerformCopyOpts = () => {
    const sourceCat = categories.find(c => c.id === copyOptsSourceCategoryId);
    const sourceOptions = sourceCat?.options || [];
    if (sourceOptions.length === 0 || copyOptsTargetIds.size === 0) {
      setCopyOptsModalOpen(false);
      return;
    }
    const baseTs = Date.now();
    const cloneOptions = (): MenuItem[] => sourceOptions.map((o, idx) => ({
      ...(JSON.parse(JSON.stringify(o)) as MenuItem),
      id: `option_${baseTs}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
    }));
    updateCategories(categories.map(c => {
      if (!copyOptsTargetIds.has(c.id)) return c;
      return { ...c, options: [...(c.options || []), ...cloneOptions()] };
    }));
    setCopyOptsModalOpen(false);
  };

  // トグルUI共通ヘルパー
  const renderToggle = (checked: boolean, onChange: (v: boolean) => void) => (
    <label className="relative inline-flex items-center cursor-pointer">
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} className="sr-only" />
      <div className={`w-11 h-6 rounded-full transition-colors ${checked ? themeClasses.toggle.enabled : themeClasses.toggle.disabled}`}>
        <div className={`w-5 h-5 bg-white rounded-full shadow-md transform transition-transform ${checked ? 'translate-x-5' : 'translate-x-0'} mt-0.5 ml-0.5`}></div>
      </div>
    </label>
  );

  const [settingsOpen, setSettingsOpen] = useState(false);
  // フォームの見出し文言（メニュー欄 / オプション欄）の編集パネル
  const [headingsOpen, setHeadingsOpen] = useState(false);

  // スタッフ選択: 店舗に連携している Google カレンダー一覧
  const [staffCalendars, setStaffCalendars] = useState<Array<{ id: string; summary: string; primary: boolean }>>([]);
  const [staffCalendarError, setStaffCalendarError] = useState('');
  const [staffCalendarsLoaded, setStaffCalendarsLoaded] = useState(false);

  React.useEffect(() => {
    if (!form.config?.staff_selection?.enabled || staffCalendarsLoaded) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/stores/${form.store_id}/calendar/list`, { credentials: 'include' });
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (res.ok && Array.isArray(data.calendars)) {
          setStaffCalendars(data.calendars);
          setStaffCalendarError('');
        } else {
          setStaffCalendars([]);
          setStaffCalendarError(data.error || 'カレンダー一覧の取得に失敗しました');
        }
      } catch {
        if (!cancelled) {
          setStaffCalendars([]);
          setStaffCalendarError('カレンダー一覧の取得に失敗しました');
        }
      } finally {
        if (!cancelled) setStaffCalendarsLoaded(true);
      }
    })();
    return () => { cancelled = true; };
  }, [form.config?.staff_selection?.enabled, form.store_id, staffCalendarsLoaded]);

  // スタッフごとのメニュー/オプション表示設定モーダル（開いているスタッフの index）
  const [staffMenuModalIndex, setStaffMenuModalIndex] = useState<number | null>(null);
  // スタッフごとの希望日時設定モーダル
  const [staffScheduleModalIndex, setStaffScheduleModalIndex] = useState<number | null>(null);
  // 指名料の入力欄を開いているスタッフ（ID）
  const [staffFeeOpenId, setStaffFeeOpenId] = useState<string | null>(null);

  // 画像orテキスト設置ブロック
  const [uploadingBlockId, setUploadingBlockId] = useState<string | null>(null);
  // 画像orテキスト設置ブロックの表示位置。フォームの実際の並び順に合わせて動的に生成する
  // （カスタムフィールドは項目ごと、第三希望日時モードは各希望ごとに選択可能）
  const contentBlockAnchors = (() => {
    const anchors: Array<{ value: string; label: string }> = [
      { value: 'name', label: 'お名前' },
      { value: 'phone', label: '電話番号' },
      { value: 'email', label: 'メールアドレス' },
      { value: 'staff', label: '担当スタッフ' },
    ];
    (form.config?.custom_fields || []).forEach((f) => {
      anchors.push({ value: `custom_${f.id}`, label: `カスタム: ${f.title || '項目'}` });
    });
    anchors.push({ value: 'menu', label: 'メニュー' });
    if (form.config?.calendar_settings?.booking_mode === 'multiple_dates') {
      anchors.push({ value: 'datetime', label: '希望日時（全体）' });
      anchors.push({ value: 'datetime_1', label: '第一希望日時' });
      anchors.push({ value: 'datetime_2', label: '第二希望日時' });
      anchors.push({ value: 'datetime_3', label: '第三希望日時' });
    } else {
      anchors.push({ value: 'datetime', label: '希望日時' });
    }
    anchors.push({ value: 'message', label: 'メッセージ' });
    anchors.push({ value: 'summary', label: 'ご予約内容' });
    anchors.push({ value: 'submit', label: '送信ボタン' });
    return anchors;
  })();

  // カスタムフィールドの表示位置変更（セクションのみ指定可。カスタム項目同士の入れ子は不可）
  const placementAnchors = contentBlockAnchors.filter(a => !a.value.startsWith('custom_'));
  const [placementEditFieldId, setPlacementEditFieldId] = useState<string | null>(null);
  const updateCustomFieldPlacement = (index: number, placement?: { anchor: string; position: 'above' | 'below' }) => {
    const currentFields = [...(form.config?.custom_fields || [])];
    if (!currentFields[index]) return;
    currentFields[index] = { ...currentFields[index], placement };
    onUpdate({ ...form, config: { ...form.config, custom_fields: currentFields } });
  };

  const currentContentBlocks = () => form.config?.content_blocks || [];
  const updateContentBlocks = (blocks: NonNullable<Form['config']['content_blocks']>) => {
    onUpdate({ ...form, config: { ...form.config, content_blocks: blocks } });
  };
  const updateContentBlock = (index: number, patch: Partial<NonNullable<Form['config']['content_blocks']>[number]>) => {
    const next = [...currentContentBlocks()];
    if (!next[index]) return;
    next[index] = { ...next[index], ...patch };
    updateContentBlocks(next);
  };
  const moveContentBlock = (index: number, direction: 'up' | 'down') => {
    const next = [...currentContentBlocks()];
    const target = direction === 'up' ? index - 1 : index + 1;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    updateContentBlocks(next);
  };
  // テキストブロック: textarea の選択範囲に色タグを適用
  // カスタムフィールドの部分更新ヘルパー（説明テキスト・リンクボタン編集用）
  const updateCustomFieldAt = (index: number, patch: Partial<NonNullable<Form['config']['custom_fields']>[number]>) => {
    const currentFields = [...(form.config?.custom_fields || [])];
    currentFields[index] = { ...currentFields[index], ...patch };
    onUpdate({ ...form, config: { ...form.config, custom_fields: currentFields } });
  };
  // カスタムフィールドの選択肢ごとの追加質問（モーダルで編集中の対象）
  const [followUpTarget, setFollowUpTarget] = useState<{ fieldIndex: number; optIndex: number } | null>(null);
  // カスタムフィールドの選択肢ごとの「設定」モーダル（送信時の追加メッセージ / タグ）
  const [optionSettingsTarget, setOptionSettingsTarget] = useState<{ fieldIndex: number; optIndex: number } | null>(null);
  const optionSettingsField = optionSettingsTarget ? (form.config?.custom_fields || [])[optionSettingsTarget.fieldIndex] : undefined;
  const optionSettingsOption = optionSettingsTarget && optionSettingsField ? (optionSettingsField.options || [])[optionSettingsTarget.optIndex] : undefined;
  const updateOptionSettings = (patch: { extra_message?: OptionExtraMessage; tags?: string[] }) => {
    if (!optionSettingsTarget) return;
    const currentFields = [...(form.config?.custom_fields || [])];
    const field = currentFields[optionSettingsTarget.fieldIndex];
    if (!field) return;
    const newOptions = [...(field.options || [])];
    if (!newOptions[optionSettingsTarget.optIndex]) return;
    newOptions[optionSettingsTarget.optIndex] = { ...newOptions[optionSettingsTarget.optIndex], ...patch };
    currentFields[optionSettingsTarget.fieldIndex] = { ...field, options: newOptions };
    onUpdate({ ...form, config: { ...form.config, custom_fields: currentFields } });
  };
  const followUpField = followUpTarget ? (form.config?.custom_fields || [])[followUpTarget.fieldIndex] : undefined;
  const followUpOption = followUpTarget && followUpField ? (followUpField.options || [])[followUpTarget.optIndex] : undefined;
  const updateFollowUpQuestions = (questions: AdditionalQuestion[]) => {
    if (!followUpTarget) return;
    const currentFields = [...(form.config?.custom_fields || [])];
    const field = currentFields[followUpTarget.fieldIndex];
    if (!field) return;
    const newOptions = [...(field.options || [])];
    if (!newOptions[followUpTarget.optIndex]) return;
    newOptions[followUpTarget.optIndex] = {
      ...newOptions[followUpTarget.optIndex],
      additional_questions: questions.length > 0 ? questions : undefined,
    };
    currentFields[followUpTarget.fieldIndex] = { ...field, options: newOptions };
    onUpdate({ ...form, config: { ...form.config, custom_fields: currentFields } });
  };
  // カスタムフィールドの表示トリガー: 種別ごとの選択肢（フォーム設定から動的に生成）
  type TriggerType = 'visit_count' | 'menu' | 'option' | 'staff' | 'gender' | 'coupon' | 'custom_field';
  const TRIGGER_TYPE_LABELS: Array<{ value: TriggerType; label: string }> = [
    { value: 'visit_count', label: 'ご来店回数の選択肢' },
    { value: 'menu', label: 'メニュー' },
    { value: 'option', label: 'オプション' },
    { value: 'staff', label: '担当スタッフ' },
    { value: 'gender', label: '性別' },
    { value: 'coupon', label: 'クーポン' },
    { value: 'custom_field', label: 'カスタム項目の選択肢' },
  ];
  // custom_field トリガーはプルダウン 1 つで「項目 > 選択肢」を選ぶため、値を `${field_id}::${value}` にまとめる
  const CUSTOM_FIELD_TRIGGER_SEP = '::';
  const customFieldTriggerKey = (t: { field_id?: string; value: string }) => `${t.field_id || ''}${CUSTOM_FIELD_TRIGGER_SEP}${t.value}`;
  const getTriggerValueOptions = (type: TriggerType, selfFieldId?: string): Array<{ value: string; label: string }> => {
    const cfg = form.config;
    switch (type) {
      case 'custom_field': {
        const out: Array<{ value: string; label: string }> = [];
        (cfg?.custom_fields || []).forEach(f => {
          if (f.id === selfFieldId) return;
          if (f.type !== 'radio' && f.type !== 'checkbox' && f.type !== 'select') return;
          (f.options || []).forEach(o => {
            if (!o.value) return;
            out.push({ value: customFieldTriggerKey({ field_id: f.id, value: o.value }), label: `${f.title || '（無題）'} > ${o.label || o.value}` });
          });
        });
        return out;
      }
      case 'visit_count':
        return (cfg?.visit_count_selection?.options || []).map(o => ({ value: o.value, label: o.label || o.value }));
      case 'menu': {
        const out: Array<{ value: string; label: string }> = [];
        (cfg?.menu_structure?.categories || []).forEach(c => (c.menus || []).forEach(m => out.push({ value: m.id, label: `${c.display_name || c.name} > ${m.name}` })));
        (cfg?.menu_structure?.menus || []).forEach(m => out.push({ value: m.id, label: m.name }));
        return out;
      }
      case 'option': {
        const out: Array<{ value: string; label: string }> = [];
        (cfg?.menu_structure?.categories || []).forEach(c => {
          (c.menus || []).forEach(m => (m.options || []).forEach(o => out.push({ value: o.id, label: `${m.name} > ${o.name}` })));
          (c.options || []).forEach(o => out.push({ value: o.id, label: `${c.display_name || c.name}（共通） > ${o.name}` }));
        });
        return out;
      }
      case 'staff':
        return (cfg?.staff_selection?.staff || []).map(s => ({ value: s.id, label: s.name }));
      case 'gender':
        return (cfg?.gender_selection?.options || []).map(o => ({ value: o.value, label: o.label }));
      case 'coupon':
        return (cfg?.coupon_selection?.options || []).map(o => ({ value: o.value, label: o.label }));
      default:
        return [];
    }
  };

  // カスタム項目に添える画像のアップロード（menuId = custom_field_{id}。差し替え時は古い画像を削除）
  const [uploadingCustomFieldId, setUploadingCustomFieldId] = useState<string | null>(null);
  const handleCustomFieldImageUpload = async (index: number, file: File) => {
    const field = (form.config?.custom_fields || [])[index];
    if (!field) return;
    setUploadingCustomFieldId(field.id);
    try {
      const formData = new FormData();
      formData.append('file', file, file.name);
      formData.append('storeId', form.store_id);
      formData.append('menuId', `custom_field_${field.id}`);
      if (field.image_url) formData.append('oldImageUrl', field.image_url);
      const response = await fetchWithAuth('/api/upload/menu-image', { method: 'POST', body: formData });
      if (response.ok) {
        const { url } = await response.json();
        updateCustomFieldAt(index, { image_url: url });
      } else {
        const error = await response.json().catch(() => ({}));
        alert(`アップロードに失敗しました: ${error.error || ''}`);
      }
    } catch (e) {
      console.error('Custom field image upload error:', e);
      alert('アップロードに失敗しました');
    } finally {
      setUploadingCustomFieldId(null);
    }
  };

  const fieldDescTextareaRefs = React.useRef<Record<string, HTMLTextAreaElement | null>>({});
  const applyColorToFieldDesc = (index: number, fieldId: string, color: string) => {
    const ta = fieldDescTextareaRefs.current[fieldId];
    const text = (form.config?.custom_fields || [])[index]?.description || '';
    if (!ta) return;
    const start = ta.selectionStart ?? 0;
    const end = ta.selectionEnd ?? 0;
    if (start === end) {
      alert('色を付けたい部分をテキスト内でドラッグして選択してから、色を選んでください');
      return;
    }
    const next = text.slice(0, start) + `[color=${color}]` + text.slice(start, end) + '[/color]' + text.slice(end);
    updateCustomFieldAt(index, { description: next });
  };
  const clearFieldDescColors = (index: number) => {
    const text = (form.config?.custom_fields || [])[index]?.description || '';
    updateCustomFieldAt(index, {
      description: text.replace(/\[color=#[0-9a-fA-F]{3,8}\]/g, '').replace(/\[\/color\]/g, '')
    });
  };

  const blockTextareaRefs = React.useRef<Record<string, HTMLTextAreaElement | null>>({});
  const applyColorToBlockSelection = (index: number, blockId: string, color: string) => {
    const ta = blockTextareaRefs.current[blockId];
    const text = currentContentBlocks()[index]?.text || '';
    if (!ta) return;
    const start = ta.selectionStart ?? 0;
    const end = ta.selectionEnd ?? 0;
    if (start === end) {
      alert('色を付けたい部分をテキスト内でドラッグして選択してから、色を選んでください');
      return;
    }
    const next = text.slice(0, start) + `[color=${color}]` + text.slice(start, end) + '[/color]' + text.slice(end);
    updateContentBlock(index, { text: next });
  };
  const clearBlockColors = (index: number) => {
    const text = currentContentBlocks()[index]?.text || '';
    updateContentBlock(index, {
      text: text.replace(/\[color=#[0-9a-fA-F]{3,8}\]/g, '').replace(/\[\/color\]/g, '')
    });
  };

  const handleBlockImageUpload = async (index: number, file: File) => {
    const block = currentContentBlocks()[index];
    if (!block) return;
    setUploadingBlockId(block.id);
    try {
      const formData = new FormData();
      formData.append('file', file, file.name);
      formData.append('storeId', form.store_id);
      formData.append('menuId', block.id);
      if (block.image_url) formData.append('oldImageUrl', block.image_url);
      const response = await fetchWithAuth('/api/upload/menu-image', { method: 'POST', body: formData });
      if (response.ok) {
        const { url } = await response.json();
        updateContentBlock(index, { image_url: url });
      } else {
        const error = await response.json().catch(() => ({}));
        alert(`アップロードに失敗しました: ${error.error || ''}`);
      }
    } catch (e) {
      console.error('Content block image upload error:', e);
      alert('アップロードに失敗しました');
    } finally {
      setUploadingBlockId(null);
    }
  };

  const currentStaffSelection = () => (
    form.config?.staff_selection || { enabled: false, required: false, allow_no_preference: true, staff: [] }
  );

  const updateStaffSelection = (patch: Partial<NonNullable<Form['config']['staff_selection']>>) => {
    onUpdate({
      ...form,
      config: {
        ...form.config,
        staff_selection: { ...currentStaffSelection(), ...patch }
      }
    });
  };

  // メニューの詳細設定（display_options）
  const displayOptions = form.config?.menu_structure?.display_options;
  const updateDisplayOptions = (patch: Partial<NonNullable<Form['config']['menu_structure']>['display_options']>) => {
    onUpdate({
      ...form,
      config: {
        ...form.config,
        menu_structure: {
          ...form.config?.menu_structure,
          display_options: {
            ...displayOptions,
            show_price: displayOptions?.show_price ?? true,
            show_duration: displayOptions?.show_duration ?? true,
            show_description: displayOptions?.show_description ?? true,
            show_treatment_info: displayOptions?.show_treatment_info ?? false,
            ...patch,
          },
        },
      },
    });
  };

  const updateStaffMember = (index: number, patch: Partial<{ name: string; calendar_id: string; calendar_name: string; event_color_id: string; hidden_menu_ids: string[]; hidden_option_ids: string[]; schedule: StaffScheduleSettings | undefined; no_preference_assignable: boolean | undefined; nomination_fee: number | undefined }>) => {
    const staff = [...currentStaffSelection().staff];
    staff[index] = { ...staff[index], ...patch };
    // 指名料が 0 / 空ならキー自体を消す（= 指名料なし）
    if ('nomination_fee' in patch && !(sanitizeNominationFee(patch.nomination_fee) > 0)) delete staff[index].nomination_fee;
    // 希望日時設定が空になったらキー自体を消す（= フォームの設定どおり）
    if ('schedule' in patch && !patch.schedule) delete staff[index].schedule;
    // 自動割当の対象（既定）に戻したらキー自体を消す
    if ('no_preference_assignable' in patch && patch.no_preference_assignable !== false) delete staff[index].no_preference_assignable;
    updateStaffSelection({ staff });
  };

  const moveStaffMember = (index: number, direction: 'up' | 'down') => {
    const staff = [...currentStaffSelection().staff];
    const target = direction === 'up' ? index - 1 : index + 1;
    if (target < 0 || target >= staff.length) return;
    [staff[index], staff[target]] = [staff[target], staff[index]];
    updateStaffSelection({ staff });
  };

  const isStaffItemHidden = (index: number, kind: 'menu' | 'option', id: string) => {
    const member = currentStaffSelection().staff[index];
    const list = kind === 'menu' ? member?.hidden_menu_ids : member?.hidden_option_ids;
    return Array.isArray(list) && list.includes(id);
  };

  const toggleStaffHiddenItem = (index: number, kind: 'menu' | 'option', id: string, visible: boolean) => {
    const member = currentStaffSelection().staff[index];
    if (!member) return;
    const key = kind === 'menu' ? 'hidden_menu_ids' : 'hidden_option_ids';
    const current = Array.isArray(member[key]) ? (member[key] as string[]) : [];
    const next = visible ? current.filter(x => x !== id) : (current.includes(id) ? current : [...current, id]);
    updateStaffMember(index, { [key]: next });
  };

  // ご来店回数の選択肢編集
  const [visitMenuModalIndex, setVisitMenuModalIndex] = useState<number | null>(null);
  // ご来店回数の選択肢ごとのカスタムフィールド表示設定モーダル
  const [visitCustomFieldModalIndex, setVisitCustomFieldModalIndex] = useState<number | null>(null);
  const currentVisitOptions = () => form.config?.visit_count_selection?.options || [];
  const updateVisitOptions = (options: NonNullable<Form['config']['visit_count_selection']>['options']) => {
    onUpdate({
      ...form,
      config: {
        ...form.config,
        visit_count_selection: {
          ...form.config?.visit_count_selection,
          enabled: form.config?.visit_count_selection?.enabled || false,
          required: form.config?.visit_count_selection?.required || false,
          options,
        },
      },
    });
  };
  const updateVisitOption = (index: number, patch: Partial<NonNullable<Form['config']['visit_count_selection']>['options'][number]>) => {
    const next = [...currentVisitOptions()];
    if (!next[index]) return;
    next[index] = { ...next[index], ...patch };
    updateVisitOptions(next);
  };
  const moveVisitOption = (index: number, direction: 'up' | 'down') => {
    const next = [...currentVisitOptions()];
    const target = direction === 'up' ? index - 1 : index + 1;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    updateVisitOptions(next);
  };
  const isVisitItemHidden = (index: number, kind: 'menu' | 'option', id: string) => {
    const opt = currentVisitOptions()[index];
    const list = kind === 'menu' ? opt?.hidden_menu_ids : opt?.hidden_option_ids;
    return Array.isArray(list) && list.includes(id);
  };
  const toggleVisitHiddenItem = (index: number, kind: 'menu' | 'option', id: string, visible: boolean) => {
    const opt = currentVisitOptions()[index];
    if (!opt) return;
    const key = kind === 'menu' ? 'hidden_menu_ids' : 'hidden_option_ids';
    const current = Array.isArray(opt[key]) ? (opt[key] as string[]) : [];
    const next = visible ? current.filter(x => x !== id) : (current.includes(id) ? current : [...current, id]);
    updateVisitOption(index, { [key]: next });
  };
  // ご来店回数の選択肢ごとのカスタムフィールド表示設定（チェック OFF = その選択肢のとき非表示）
  const isVisitCustomFieldHidden = (index: number, fieldId: string) => {
    const opt = currentVisitOptions()[index];
    return Array.isArray(opt?.hidden_custom_field_ids) && opt.hidden_custom_field_ids.includes(fieldId);
  };
  const toggleVisitHiddenCustomField = (index: number, fieldId: string, visible: boolean) => {
    const opt = currentVisitOptions()[index];
    if (!opt) return;
    const current = Array.isArray(opt.hidden_custom_field_ids) ? opt.hidden_custom_field_ids : [];
    const next = visible ? current.filter(x => x !== fieldId) : (current.includes(fieldId) ? current : [...current, fieldId]);
    updateVisitOption(index, { hidden_custom_field_ids: next });
  };

  return (
    <div className="space-y-4">
      {/* ページヘッダー */}
      <div className="flex items-center space-x-2">
        <svg className={`w-5 h-5 ${themeClasses.text.secondary}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 10h16M4 14h16M4 18h16" />
        </svg>
        <h2 className={`text-lg font-semibold ${themeClasses.text.primary}`}>メニュー管理</h2>
      </div>

      {/* 詳細設定（折りたたみ） */}
      <div className={`${themeClasses.card} rounded-lg overflow-hidden`}>
        <button
          type="button"
          onClick={() => setSettingsOpen(v => !v)}
          className={`w-full flex items-center justify-between p-4 cursor-pointer text-left ${theme === 'light' ? 'hover:bg-gray-50' : 'hover:bg-gray-700/50'} transition-colors`}
        >
          <div className="flex items-center space-x-2">
            <svg className={`w-4 h-4 ${themeClasses.text.secondary}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
            <span className={`text-sm font-medium ${themeClasses.text.primary}`}>詳細設定</span>
            <span className={`text-xs ${themeClasses.text.tertiary}`}>（表示オプション・性別・来店回数など）</span>
          </div>
          <svg
            className={`w-4 h-4 ${themeClasses.text.secondary} transition-transform ${settingsOpen ? 'rotate-180' : ''}`}
            fill="none" stroke="currentColor" viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        </button>

        {settingsOpen && (
          <div className={`px-4 pb-4 border-t ${themeClasses.divider} space-y-4 pt-4`}>

      {/* カテゴリーまたいでの複数選択設定 */}
      <div className={`mb-6 p-4 ${themeClasses.card} rounded-lg`}>
        <div className="flex items-center justify-between">
          <div>
            <h3 className={`text-sm font-medium ${themeClasses.text.primary}`}>
              🔀 カテゴリーまたいでの複数選択
            </h3>
            <p className={`text-xs ${themeClasses.text.secondary} mt-1`}>
              複数のカテゴリーからメニューを選択できるようにします
            </p>
          </div>
          <label className="relative inline-flex items-center cursor-pointer">
            <input
              type="checkbox"
              checked={form.config?.menu_structure?.allow_cross_category_selection || false}
              onChange={(e) => {
                const updatedForm = {
                  ...form,
                  config: {
                    ...form.config,
                    menu_structure: {
                      ...form.config?.menu_structure,
                      allow_cross_category_selection: e.target.checked
                    }
                  }
                };
                onUpdate(updatedForm);
              }}
              className="sr-only"
            />
            <div className={`w-11 h-6 rounded-full transition-colors ${
              form.config?.menu_structure?.allow_cross_category_selection 
                ? themeClasses.toggle.enabled
                : themeClasses.toggle.disabled
            }`}>
              <div className={`w-5 h-5 bg-white rounded-full shadow-md transform transition-transform ${
                form.config?.menu_structure?.allow_cross_category_selection 
                  ? 'translate-x-5' 
                  : 'translate-x-0'
              } mt-0.5 ml-0.5`}></div>
            </div>
          </label>
        </div>
        {form.config?.menu_structure?.allow_cross_category_selection && (
          <div className={`mt-3 pt-3 border-t ${themeClasses.divider}`}>
            <label className={`block text-xs ${themeClasses.text.secondary} mb-1`}>選択できるメニューの数（上限）</label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={1}
                max={20}
                step={1}
                value={form.config?.menu_structure?.max_cross_category_selections ?? 3}
                onChange={(e) => {
                  const n = parseInt(e.target.value, 10);
                  onUpdate({
                    ...form,
                    config: {
                      ...form.config,
                      menu_structure: {
                        ...form.config?.menu_structure,
                        max_cross_category_selections: Number.isFinite(n) && n >= 1 ? Math.min(20, n) : 3
                      }
                    }
                  });
                }}
                className={`w-24 ${themeClasses.input} text-sm`}
              />
              <span className={`text-sm ${themeClasses.text.secondary}`}>つまで</span>
            </div>
            <p className={`text-xs ${themeClasses.text.tertiary} mt-1`}>
              お客様が同時に選べるメニューの数です（既定 3）。上限に達すると「メニューは N つまで選択できます」と案内し、追加で選べなくなります。
            </p>
          </div>
        )}
      </div>

      {/* スタッフ選択設定 */}
      <div className={`mb-6 p-4 ${themeClasses.card} rounded-lg`}>
        <div className="flex items-center justify-between">
          <div>
            <h3 className={`text-sm font-medium ${themeClasses.text.primary}`}>
              👥 スタッフ選択
            </h3>
            <p className={`text-xs ${themeClasses.text.secondary} mt-1`}>
              フォームにスタッフの単一選択ボタンを表示します。スタッフごとに Google カレンダーを紐付けると、選択されたスタッフのカレンダーで空き状況の判定と予約イベントの作成を行います
            </p>
          </div>
          <label className="relative inline-flex items-center cursor-pointer ml-4 shrink-0">
            <input
              type="checkbox"
              checked={form.config?.staff_selection?.enabled === true}
              onChange={(e) => updateStaffSelection({ enabled: e.target.checked })}
              className="sr-only"
            />
            <div className={`w-11 h-6 rounded-full transition-colors ${
              form.config?.staff_selection?.enabled === true
                ? themeClasses.toggle.enabled
                : themeClasses.toggle.disabled
            }`}>
              <div className={`w-5 h-5 bg-white rounded-full shadow-md transform transition-transform ${
                form.config?.staff_selection?.enabled === true
                  ? 'translate-x-5'
                  : 'translate-x-0'
              } mt-0.5 ml-0.5`}></div>
            </div>
          </label>
        </div>

        {form.config?.staff_selection?.enabled === true && (
          <div className="mt-4 space-y-4">
            {staffCalendarError && (
              <div className={`text-xs p-3 rounded ${theme === 'light' ? 'bg-amber-50 text-amber-700 border border-amber-200' : 'bg-amber-900/30 text-amber-300 border border-amber-700'}`}>
                ⚠️ {staffCalendarError}
                <br />スタッフ選択には店舗のGoogleカレンダー連携（店舗OAuth連携）が必要です。店舗管理画面からカレンダー連携を行ってください。
              </div>
            )}

            <div className="flex flex-wrap gap-4">
              <label className="flex items-center space-x-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.config?.staff_selection?.required === true}
                  onChange={(e) => updateStaffSelection({ required: e.target.checked })}
                  className={`h-4 w-4 text-blue-600 focus:ring-blue-500 rounded ${
                    theme === 'light' ? 'bg-gray-100 border-gray-300' : 'bg-gray-700 border-gray-600'
                  }`}
                />
                <span className={`text-sm ${themeClasses.text.secondary}`}>必須項目にする</span>
              </label>
              <label className="flex items-center space-x-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.config?.staff_selection?.allow_no_preference !== false}
                  onChange={(e) => updateStaffSelection({ allow_no_preference: e.target.checked })}
                  className={`h-4 w-4 text-blue-600 focus:ring-blue-500 rounded ${
                    theme === 'light' ? 'bg-gray-100 border-gray-300' : 'bg-gray-700 border-gray-600'
                  }`}
                />
                <span className={`text-sm ${themeClasses.text.secondary}`}>「指名なし」ボタンを表示（空いているスタッフに自動割当）</span>
              </label>
              {form.config?.staff_selection?.allow_no_preference !== false
                && (form.config?.staff_selection?.staff || []).some(m => m.name && m.calendar_id)
                && !(form.config?.staff_selection?.staff || []).some(m => m.name && m.calendar_id && m.no_preference_assignable !== false) && (
                <p className={`text-xs mt-2 ${theme === 'light' ? 'text-amber-600' : 'text-amber-400'}`}>
                  自動割当の対象にしているスタッフがいないため、フォームに「指名なし」ボタンは表示されません。
                </p>
              )}
            </div>

            {/* スタッフ同時刻に埋まるイベント数 */}
            <div className={`p-3 rounded-md ${themeClasses.card}`}>
              <label className="flex items-center space-x-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.config?.staff_selection?.max_staff_concurrent_enabled === true}
                  onChange={(e) => updateStaffSelection({ max_staff_concurrent_enabled: e.target.checked })}
                  className={`h-4 w-4 text-blue-600 focus:ring-blue-500 rounded ${
                    theme === 'light' ? 'bg-gray-100 border-gray-300' : 'bg-gray-700 border-gray-600'
                  }`}
                />
                <span className={`text-sm font-medium ${themeClasses.text.primary}`}>スタッフ同時刻に埋まるイベント数</span>
              </label>
              <p className={`text-xs ${themeClasses.text.tertiary} mt-1`}>
                ONにすると、同時刻に予定が埋まっているスタッフ数が設定数に達した時間帯は、空いているスタッフも含めて全員✕になります。
                OFFの場合は各スタッフ自身の予定だけで〇✕を判定します（現状どおり）。
              </p>
              {form.config?.staff_selection?.max_staff_concurrent_enabled === true && (
                <div className="flex items-center gap-2 mt-2">
                  <input
                    type="number"
                    min={1}
                    max={99}
                    value={form.config?.staff_selection?.max_staff_concurrent_events ?? 1}
                    onChange={(e) => {
                      const v = parseInt(e.target.value, 10);
                      updateStaffSelection({ max_staff_concurrent_events: Number.isFinite(v) && v >= 1 ? Math.min(v, 99) : 1 });
                    }}
                    className={`w-20 px-3 py-2 rounded-md ${themeClasses.input}`}
                  />
                  <span className={`text-sm ${themeClasses.text.secondary}`}>
                    人埋まったら全スタッフを✕にする
                  </span>
                </div>
              )}
            </div>

            {/* スタッフ一覧 */}
            <div className="space-y-2">
              {(form.config?.staff_selection?.staff || []).length === 0 ? (
                <p className={`text-xs text-center py-3 rounded ${themeClasses.emptyState}`}>まだスタッフがいません。「スタッフを追加」から登録してください。</p>
              ) : (
                (form.config?.staff_selection?.staff || []).map((member, index, arr) => (
                  <div key={member.id} className={`p-3 rounded-md ${themeClasses.highlight}`}>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                    <input
                      type="text"
                      value={member.name}
                      onChange={(e) => updateStaffMember(index, { name: e.target.value })}
                      placeholder={`スタッフ名（例: 田中）`}
                      className={`${themeClasses.input} text-sm flex-1 min-w-0`}
                    />
                    <select
                      value={member.calendar_id || ''}
                      onChange={(e) => {
                        const cal = staffCalendars.find(c => c.id === e.target.value);
                        updateStaffMember(index, { calendar_id: e.target.value, calendar_name: cal?.summary || '' });
                      }}
                      className={`${themeClasses.input} text-sm flex-1 min-w-0`}
                    >
                      <option value="">カレンダーを選択してください</option>
                      {/* 保存済みのカレンダーが一覧に無い場合も選択肢として表示（連携切れ等） */}
                      {member.calendar_id && !staffCalendars.some(c => c.id === member.calendar_id) && (
                        <option value={member.calendar_id}>{member.calendar_name || member.calendar_id}</option>
                      )}
                      {staffCalendars.map(cal => (
                        <option key={cal.id} value={cal.id}>{cal.summary}{cal.primary ? '（メイン）' : ''}</option>
                      ))}
                    </select>
                    <div className="flex space-x-1 shrink-0 self-end sm:self-auto">
                      <button
                        type="button"
                        onClick={() => moveStaffMember(index, 'up')}
                        disabled={index === 0}
                        title="上へ移動"
                        className={`p-1.5 rounded ${theme === 'light' ? 'text-gray-500 hover:text-gray-700 hover:bg-white' : 'text-gray-400 hover:text-gray-200 hover:bg-gray-700'} disabled:opacity-30 disabled:cursor-not-allowed`}
                      >
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" /></svg>
                      </button>
                      <button
                        type="button"
                        onClick={() => moveStaffMember(index, 'down')}
                        disabled={index === arr.length - 1}
                        title="下へ移動"
                        className={`p-1.5 rounded ${theme === 'light' ? 'text-gray-500 hover:text-gray-700 hover:bg-white' : 'text-gray-400 hover:text-gray-200 hover:bg-gray-700'} disabled:opacity-30 disabled:cursor-not-allowed`}
                      >
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm(`スタッフ「${member.name || '（名称未設定）'}」を削除しますか？`)) {
                            updateStaffSelection({ staff: currentStaffSelection().staff.filter((_, i) => i !== index) });
                          }
                        }}
                        title="削除"
                        className={`p-1.5 rounded text-red-400 hover:text-red-300 ${theme === 'light' ? 'hover:bg-white' : 'hover:bg-gray-700'}`}
                      >
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                      </button>
                    </div>
                  </div>
                  {/* スタッフごとの予約イベント色 */}
                  <div className="flex flex-wrap items-center gap-1.5 mt-2">
                    <span className={`text-xs ${themeClasses.text.secondary} mr-1`}>イベント色:</span>
                    <button
                      type="button"
                      onClick={() => updateStaffMember(index, { event_color_id: '' })}
                      className={`px-2 h-6 rounded-full border text-[10px] font-medium transition-all ${
                        !member.event_color_id
                          ? (theme === 'light' ? 'border-[rgb(244,144,49)] text-[rgb(244,144,49)]' : 'border-cyan-400 text-cyan-300')
                          : (theme === 'light' ? 'border-gray-300 text-gray-500 hover:border-gray-400' : 'border-gray-600 text-gray-400 hover:border-gray-500')
                      }`}
                    >
                      デフォルト
                    </button>
                    {GOOGLE_EVENT_COLORS.map((color) => {
                      const selected = member.event_color_id === color.id;
                      return (
                        <button
                          key={color.id}
                          type="button"
                          title={color.name}
                          onClick={() => updateStaffMember(index, { event_color_id: color.id })}
                          className={`w-5 h-5 rounded-full transition-all ${
                            selected
                              ? 'ring-2 ring-offset-1 scale-110 ' + (theme === 'light' ? 'ring-[rgb(244,144,49)] ring-offset-white' : 'ring-cyan-400 ring-offset-gray-800')
                              : 'hover:scale-105'
                          }`}
                          style={{ backgroundColor: color.hex }}
                        />
                      );
                    })}
                  </div>
                  {/* スタッフごとのメニュー/オプション表示設定 */}
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setStaffMenuModalIndex(index)}
                      className={`px-2 py-1 text-xs rounded-md ${themeClasses.button.secondary}`}
                    >
                      メニューオプション設定
                      {((member.hidden_menu_ids?.length || 0) + (member.hidden_option_ids?.length || 0)) > 0
                        ? `（${(member.hidden_menu_ids?.length || 0) + (member.hidden_option_ids?.length || 0)}件 非表示中）`
                        : ''}
                    </button>
                    {/* スタッフごとの希望日時設定（営業時間・ルールの上書き。カレンダー表示モードのみ有効） */}
                    <button
                      type="button"
                      onClick={() => setStaffScheduleModalIndex(index)}
                      className={`px-2 py-1 text-xs rounded-md ${themeClasses.button.secondary}`}
                    >
                      希望日時設定
                      {countStaffScheduleOverrides(member.schedule) > 0 ? `（${countStaffScheduleOverrides(member.schedule)}項目 個別設定）` : ''}
                    </button>
                    {/* スタッフごとの指名料（指名した予約の合計金額に 1 回だけ足す） */}
                    <button
                      type="button"
                      data-testid={`staff-fee-button-${index}`}
                      onClick={() => setStaffFeeOpenId(staffFeeOpenId === member.id ? null : member.id)}
                      className={`px-2 py-1 text-xs rounded-md ${themeClasses.button.secondary}`}
                    >
                      指名料設定
                      {formatNominationFee(member.nomination_fee) ? `（${formatNominationFee(member.nomination_fee)}）` : '（なし）'}
                    </button>
                  </div>
                  {staffFeeOpenId === member.id && (
                    <div className={`mt-2 p-2 rounded-md border ${theme === 'light' ? 'border-gray-200 bg-white' : 'border-gray-600 bg-gray-800'}`}>
                      <label className={`block text-xs font-medium mb-1 ${themeClasses.text.secondary}`}>指名料（円）</label>
                      <div className="flex items-center gap-2">
                        <span className={`text-sm ${themeClasses.text.secondary}`}>＋</span>
                        <input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          max={NOMINATION_FEE_MAX}
                          step={100}
                          data-testid={`staff-fee-input-${index}`}
                          value={member.nomination_fee ?? ''}
                          onChange={(e) => updateStaffMember(index, { nomination_fee: sanitizeNominationFee(e.target.value) || undefined })}
                          placeholder="0"
                          className={`${themeClasses.input} text-sm w-32`}
                        />
                        <span className={`text-sm ${themeClasses.text.secondary}`}>円</span>
                        {sanitizeNominationFee(member.nomination_fee) > 0 && (
                          <button
                            type="button"
                            onClick={() => updateStaffMember(index, { nomination_fee: undefined })}
                            className={`px-2 py-1 text-xs rounded-md ${themeClasses.button.secondary}`}
                          >
                            指名料なしに戻す
                          </button>
                        )}
                      </div>
                      <p className={`text-xs mt-1 ${themeClasses.text.tertiary}`}>
                        空欄 / 0 = 指名料なし。設定すると、フォームのスタッフのボタンに「{formatNominationFee(member.nomination_fee) || '＋500円'}」と表示し、
                        このスタッフを指名した予約の合計金額（メニュー・オプションの料金の合計）に 1 回だけ足します。
                        「指名なし」でこのスタッフに割り当てられたときは足しません。
                      </p>
                    </div>
                  )}
                  {/* 「指名なし」の自動割当の対象にするか（「指名なし」ボタンを表示しているときだけ） */}
                  {form.config?.staff_selection?.allow_no_preference !== false && (
                    <div className="mt-2">
                      <label className="flex items-center space-x-2">
                        <input
                          type="checkbox"
                          data-testid={`staff-no-preference-${index}`}
                          checked={member.no_preference_assignable !== false}
                          onChange={(e) => updateStaffMember(index, { no_preference_assignable: e.target.checked ? undefined : false })}
                          className="rounded"
                        />
                        <span className={`text-xs ${themeClasses.text.secondary}`}>「指名なし」の自動割当の対象にする</span>
                      </label>
                      {member.no_preference_assignable === false && (
                        <p className={`text-xs mt-1 ${themeClasses.text.tertiary}`}>
                          このスタッフは指名されたときだけ担当します。「指名なし」の予約は他のスタッフに割り当てられます。
                        </p>
                      )}
                    </div>
                  )}
                  </div>
                ))
              )}
              <button
                type="button"
                onClick={() => updateStaffSelection({
                  staff: [
                    ...currentStaffSelection().staff,
                    { id: Math.random().toString(36).slice(2, 11), name: '', calendar_id: '', calendar_name: '' }
                  ]
                })}
                className={`w-full px-3 py-2 text-sm rounded-md ${themeClasses.button.secondary}`}
              >
                ＋ スタッフを追加
              </button>
              {(form.config?.staff_selection?.staff || []).some(m => m.name && !m.calendar_id) && (
                <p className={`text-xs ${theme === 'light' ? 'text-amber-600' : 'text-amber-400'}`}>
                  ※ カレンダー未選択のスタッフはフォームに表示されません
                </p>
              )}
            </div>
          </div>
        )}
      </div>

      {/* スタッフごとのメニュー/オプション表示設定モーダル */}
      <Dialog open={staffMenuModalIndex !== null} onOpenChange={(open) => { if (!open) setStaffMenuModalIndex(null); }}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              メニューオプション設定
              {staffMenuModalIndex !== null && currentStaffSelection().staff[staffMenuModalIndex]
                ? `（${currentStaffSelection().staff[staffMenuModalIndex].name || 'スタッフ'}）`
                : ''}
            </DialogTitle>
            <DialogDescription>
              チェックを外したメニュー・オプションは、このスタッフが選択されているときに予約フォームへ表示されません（デフォルトはすべて表示）。
            </DialogDescription>
          </DialogHeader>
          {staffMenuModalIndex !== null && (
            <div className="space-y-4">
              {(form.config?.menu_structure?.categories || []).length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-4">メニューがまだ登録されていません。先にカテゴリー・メニューを作成してください。</p>
              ) : (
                (form.config?.menu_structure?.categories || []).map(category => (
                  <div key={category.id} className="space-y-2 border rounded-md p-3">
                    <h4 className="text-sm font-semibold">{category.display_name || category.name}</h4>
                    {category.menus.map(menu => (
                      <div key={menu.id} className="ml-1 space-y-1">
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={!isStaffItemHidden(staffMenuModalIndex, 'menu', menu.id)}
                            onChange={(e) => toggleStaffHiddenItem(staffMenuModalIndex, 'menu', menu.id, e.target.checked)}
                            className="h-4 w-4 rounded"
                          />
                          <span className="text-sm">{menu.name}</span>
                        </label>
                        {(menu.options || []).map(opt => (
                          <label key={opt.id} className="flex items-center gap-2 cursor-pointer ml-6">
                            <input
                              type="checkbox"
                              checked={!isStaffItemHidden(staffMenuModalIndex, 'option', opt.id)}
                              onChange={(e) => toggleStaffHiddenItem(staffMenuModalIndex, 'option', opt.id, e.target.checked)}
                              className="h-4 w-4 rounded"
                            />
                            <span className="text-xs text-muted-foreground">{opt.name}（オプション）</span>
                          </label>
                        ))}
                      </div>
                    ))}
                    {(category.options || []).length > 0 && (
                      <div className="ml-1 space-y-1 pt-1">
                        <p className="text-xs text-muted-foreground">カテゴリー共通オプション</p>
                        {(category.options || []).map(opt => (
                          <label key={opt.id} className="flex items-center gap-2 cursor-pointer ml-2">
                            <input
                              type="checkbox"
                              checked={!isStaffItemHidden(staffMenuModalIndex, 'option', opt.id)}
                              onChange={(e) => toggleStaffHiddenItem(staffMenuModalIndex, 'option', opt.id, e.target.checked)}
                              className="h-4 w-4 rounded"
                            />
                            <span className="text-xs">{opt.name}</span>
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
          <DialogFooter>
            <Button onClick={() => setStaffMenuModalIndex(null)}>閉じる</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* スタッフごとの希望日時設定モーダル */}
      <Dialog open={staffScheduleModalIndex !== null} onOpenChange={(open) => { if (!open) setStaffScheduleModalIndex(null); }}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              希望日時設定
              {staffScheduleModalIndex !== null && currentStaffSelection().staff[staffScheduleModalIndex]
                ? `（${currentStaffSelection().staff[staffScheduleModalIndex].name || 'スタッフ'}）`
                : ''}
            </DialogTitle>
            <DialogDescription>
              このスタッフが選ばれているときの受付時間・予約ルールです。「フォームの設定を使う」の項目は営業時間・ルールタブの設定がそのまま使われます。
              指名なしのときは、出勤していて空いているスタッフが 1 人でもいれば〇になります（メニューオプション設定で非表示にしたメニュー・オプションを含む予約では、そのスタッフは数えません）。
            </DialogDescription>
          </DialogHeader>
          {(form.config?.calendar_settings?.booking_mode || 'calendar') !== 'calendar' && (
            <p className="text-xs p-3 rounded bg-amber-50 text-amber-700 border border-amber-200">
              この設定は日時選択モードが「カレンダー表示」のときだけ使われます（現在は第三希望日時選択）。
            </p>
          )}
          {staffScheduleModalIndex !== null && currentStaffSelection().staff[staffScheduleModalIndex] && (
            <StaffScheduleEditor
              schedule={currentStaffSelection().staff[staffScheduleModalIndex].schedule}
              calendarSettings={form.config?.calendar_settings}
              theme={theme}
              onChange={(next) => updateStaffMember(staffScheduleModalIndex, { schedule: next })}
            />
          )}
          <DialogFooter>
            <Button onClick={() => setStaffScheduleModalIndex(null)}>閉じる</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ご来店回数の選択肢ごとのカスタムフィールド表示設定モーダル */}
      <Dialog open={visitCustomFieldModalIndex !== null} onOpenChange={(open) => { if (!open) setVisitCustomFieldModalIndex(null); }}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              カスタムフィールド表示設定
              {visitCustomFieldModalIndex !== null && currentVisitOptions()[visitCustomFieldModalIndex]
                ? `（${currentVisitOptions()[visitCustomFieldModalIndex].label || '選択肢'}）`
                : ''}
            </DialogTitle>
            <DialogDescription>
              チェックを外したカスタムフィールドは、この選択肢が選ばれているときに予約フォームへ表示されません（デフォルトはすべて表示）。非表示の項目は必須でも送信をブロックしません。
            </DialogDescription>
          </DialogHeader>
          {visitCustomFieldModalIndex !== null && (
            <div className="space-y-2">
              {(form.config?.custom_fields || []).length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-4">カスタムフィールドがまだ登録されていません。先に詳細設定のカスタムフィールドで項目を追加してください。</p>
              ) : (
                (form.config?.custom_fields || []).map((field, fieldIndex) => (
                  <label key={field.id} className="flex items-center gap-2 cursor-pointer border rounded-md p-2">
                    <input
                      type="checkbox"
                      checked={!isVisitCustomFieldHidden(visitCustomFieldModalIndex, field.id)}
                      onChange={(e) => toggleVisitHiddenCustomField(visitCustomFieldModalIndex, field.id, e.target.checked)}
                      className="h-4 w-4 rounded"
                    />
                    <span className="text-sm">{fieldIndex + 1}. {field.title || '（項目名なし）'}</span>
                    {field.required && <span className="text-[10px] text-red-500">必須</span>}
                  </label>
                ))
              )}
            </div>
          )}
          <DialogFooter>
            <Button onClick={() => setVisitCustomFieldModalIndex(null)}>閉じる</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ご来店回数の選択肢ごとのメニュー/オプション表示設定モーダル */}
      <Dialog open={visitMenuModalIndex !== null} onOpenChange={(open) => { if (!open) setVisitMenuModalIndex(null); }}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              メニューオプション設定
              {visitMenuModalIndex !== null && currentVisitOptions()[visitMenuModalIndex]
                ? `（${currentVisitOptions()[visitMenuModalIndex].label || '選択肢'}）`
                : ''}
            </DialogTitle>
            <DialogDescription>
              チェックを外したメニュー・オプションは、この選択肢が選ばれているときに予約フォームへ表示されません（デフォルトはすべて表示）。
            </DialogDescription>
          </DialogHeader>
          {visitMenuModalIndex !== null && (
            <div className="space-y-4">
              {(form.config?.menu_structure?.categories || []).length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-4">メニューがまだ登録されていません。先にカテゴリー・メニューを作成してください。</p>
              ) : (
                (form.config?.menu_structure?.categories || []).map(category => (
                  <div key={category.id} className="space-y-2 border rounded-md p-3">
                    <h4 className="text-sm font-semibold">{category.display_name || category.name}</h4>
                    {category.menus.map(menu => (
                      <div key={menu.id} className="ml-1 space-y-1">
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={!isVisitItemHidden(visitMenuModalIndex, 'menu', menu.id)}
                            onChange={(e) => toggleVisitHiddenItem(visitMenuModalIndex, 'menu', menu.id, e.target.checked)}
                            className="h-4 w-4 rounded"
                          />
                          <span className="text-sm">{menu.name}</span>
                        </label>
                        {(menu.options || []).map(mo => (
                          <label key={mo.id} className="flex items-center gap-2 cursor-pointer ml-6">
                            <input
                              type="checkbox"
                              checked={!isVisitItemHidden(visitMenuModalIndex, 'option', mo.id)}
                              onChange={(e) => toggleVisitHiddenItem(visitMenuModalIndex, 'option', mo.id, e.target.checked)}
                              className="h-4 w-4 rounded"
                            />
                            <span className="text-xs text-muted-foreground">{mo.name}（オプション）</span>
                          </label>
                        ))}
                      </div>
                    ))}
                    {(category.options || []).length > 0 && (
                      <div className="ml-1 space-y-1 pt-1">
                        <p className="text-xs text-muted-foreground">カテゴリー共通オプション</p>
                        {(category.options || []).map(co => (
                          <label key={co.id} className="flex items-center gap-2 cursor-pointer ml-2">
                            <input
                              type="checkbox"
                              checked={!isVisitItemHidden(visitMenuModalIndex, 'option', co.id)}
                              onChange={(e) => toggleVisitHiddenItem(visitMenuModalIndex, 'option', co.id, e.target.checked)}
                              className="h-4 w-4 rounded"
                            />
                            <span className="text-xs">{co.name}</span>
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
          <DialogFooter>
            <Button onClick={() => setVisitMenuModalIndex(null)}>閉じる</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* メニューの詳細設定 */}
      <div className={`mb-6 p-4 ${themeClasses.card} rounded-lg`}>
        <div className="mb-3">
          <h3 className={`text-sm font-medium ${themeClasses.text.primary}`}>
            🍽 メニューの詳細設定
          </h3>
          <p className={`text-xs ${themeClasses.text.secondary} mt-1`}>
            メニュー編集の「説明（オプション）」「画像（オプション）」を予約フォームでどう見せるかを設定します
          </p>
        </div>
        <div className="space-y-3">
          <label className="flex items-start space-x-2 cursor-pointer">
            <input
              type="checkbox"
              checked={displayOptions?.hide_detail_popup === true}
              onChange={(e) => updateDisplayOptions({ hide_detail_popup: e.target.checked })}
              className={`mt-0.5 h-4 w-4 text-blue-600 focus:ring-blue-500 rounded ${
                theme === 'light' ? 'bg-gray-100 border-gray-300' : 'bg-gray-700 border-gray-600'
              }`}
            />
            <span className={`text-sm ${themeClasses.text.secondary}`}>
              メニューをタップしたときの詳細モーダルを表示しない
              <span className={`block text-xs ${themeClasses.text.secondary} opacity-80`}>
                説明や画像を設定したメニュー・サブメニュー・オプションを選んだときに出る、内容確認のポップアップを出しません
              </span>
            </span>
          </label>
          <label className="flex items-start space-x-2 cursor-pointer">
            <input
              type="checkbox"
              checked={displayOptions?.show_description === false}
              onChange={(e) => updateDisplayOptions({ show_description: !e.target.checked })}
              className={`mt-0.5 h-4 w-4 text-blue-600 focus:ring-blue-500 rounded ${
                theme === 'light' ? 'bg-gray-100 border-gray-300' : 'bg-gray-700 border-gray-600'
              }`}
            />
            <span className={`text-sm ${themeClasses.text.secondary}`}>
              メニュー名の下の説明文（グレー文字）を表示しない
              <span className={`block text-xs ${themeClasses.text.secondary} opacity-80`}>
                メニュー・オプションのボタンに出る「説明（オプション）」のテキストを非表示にします（詳細モーダル内には表示されます）
              </span>
            </span>
          </label>
          <label className="flex items-start space-x-2 cursor-pointer">
            <input
              type="checkbox"
              checked={displayOptions?.menu_image_display === 'thumbnail'}
              onChange={(e) => updateDisplayOptions({ menu_image_display: e.target.checked ? 'thumbnail' : 'hidden' })}
              className={`mt-0.5 h-4 w-4 text-blue-600 focus:ring-blue-500 rounded ${
                theme === 'light' ? 'bg-gray-100 border-gray-300' : 'bg-gray-700 border-gray-600'
              }`}
            />
            <span className={`text-sm ${themeClasses.text.secondary}`}>
              画像（オプション）を設定したメニューは、ボタンの左側に画像を小さく表示する
              <span className={`block text-xs ${themeClasses.text.secondary} opacity-80`}>
                OFF のときはボタンに画像は出ません（詳細モーダルにのみ表示）
              </span>
            </span>
          </label>
        </div>
      </div>

      {/* 注意書き */}
      <div className={`p-4 ${themeClasses.card} rounded-lg`}>
        <div className="mb-2">
          <h3 className={`text-sm font-medium ${themeClasses.text.primary}`}>
            📢 注意書き
          </h3>
          <p className={`text-xs ${themeClasses.text.secondary} mt-1`}>
            フォーム上部にピンク背景で表示されます（任意）
          </p>
        </div>
        <textarea
          value={form.config?.basic_info?.notice || ''}
          onChange={(e) => {
            const updatedForm = {
              ...form,
              config: {
                ...form.config,
                basic_info: {
                  ...form.config?.basic_info,
                  notice: e.target.value
                }
              }
            };
            onUpdate(updatedForm);
          }}
          placeholder="例：〇〇のご予約はお電話にてお問い合わせください。"
          rows={3}
          className={`w-full text-sm rounded-md border px-3 py-2 resize-none focus:outline-none focus:ring-2 focus:ring-cyan-500 ${
            theme === 'light'
              ? 'bg-white border-gray-300 text-gray-900 placeholder-gray-400'
              : 'bg-gray-700 border-gray-600 text-white placeholder-gray-500'
          }`}
        />

        {/* リンクボタン */}
        <div className="mt-3 space-y-2">
          <div className="flex items-center justify-between">
            <p className={`text-xs ${themeClasses.text.secondary}`}>
              リンクボタン（注意書きの下に表示。例: ホームページのURL、電話は tel:0312345678）
            </p>
            <button
              type="button"
              onClick={() => {
                const current = form.config?.basic_info?.notice_buttons || [];
                onUpdate({
                  ...form,
                  config: {
                    ...form.config,
                    basic_info: {
                      ...form.config?.basic_info,
                      notice_buttons: [
                        ...current,
                        { id: `nb_${Math.random().toString(36).slice(2, 9)}`, label: '', url: '' }
                      ]
                    }
                  }
                });
              }}
              className={`px-2 py-1 text-xs rounded-md shrink-0 ${themeClasses.button.secondary}`}
            >
              ＋ ボタン追加
            </button>
          </div>
          {(form.config?.basic_info?.notice_buttons || []).map((btn, index) => (
            <div key={btn.id} className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={btn.label}
                onChange={(e) => {
                  const next = [...(form.config?.basic_info?.notice_buttons || [])];
                  next[index] = { ...next[index], label: e.target.value };
                  onUpdate({ ...form, config: { ...form.config, basic_info: { ...form.config?.basic_info, notice_buttons: next } } });
                }}
                placeholder="ボタン名（例: ホームページ）"
                className={`${themeClasses.input} text-sm flex-1 min-w-0`}
              />
              <input
                type="text"
                value={btn.url}
                onChange={(e) => {
                  const next = [...(form.config?.basic_info?.notice_buttons || [])];
                  next[index] = { ...next[index], url: e.target.value };
                  onUpdate({ ...form, config: { ...form.config, basic_info: { ...form.config?.basic_info, notice_buttons: next } } });
                }}
                placeholder="URL（例: https://example.com / tel:0312345678）"
                className={`${themeClasses.input} text-sm flex-1 min-w-0`}
              />
              <button
                type="button"
                onClick={() => {
                  const next = (form.config?.basic_info?.notice_buttons || []).filter((_, i) => i !== index);
                  onUpdate({ ...form, config: { ...form.config, basic_info: { ...form.config?.basic_info, notice_buttons: next } } });
                }}
                title="削除"
                className={`p-1.5 rounded text-red-400 hover:text-red-300 self-end sm:self-auto shrink-0 ${theme === 'light' ? 'hover:bg-gray-100' : 'hover:bg-gray-700'}`}
              >
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* 画像orテキスト設置 */}
      <div className={`p-4 ${themeClasses.card} rounded-lg`}>
        <div className="flex items-center justify-between mb-2">
          <div>
            <h3 className={`text-sm font-medium ${themeClasses.text.primary}`}>
              🖼️ 画像orテキスト設置
            </h3>
            <p className={`text-xs ${themeClasses.text.secondary} mt-1`}>
              フォームの各項目の上または下に、任意のテキストや画像を表示できます
            </p>
          </div>
          <button
            type="button"
            onClick={() => updateContentBlocks([
              ...currentContentBlocks(),
              { id: `cb_${Math.random().toString(36).slice(2, 9)}`, type: 'text', text: '', image_url: '', anchor: 'name', position: 'above' }
            ])}
            className={`px-2 py-1 text-xs rounded-md shrink-0 ${themeClasses.button.secondary}`}
          >
            ＋ 追加
          </button>
        </div>
        {currentContentBlocks().length === 0 ? (
          <p className={`text-xs ${themeClasses.text.tertiary}`}>「＋ 追加」でテキストまたは画像のブロックを追加できます</p>
        ) : (
          <div className="space-y-3">
            {currentContentBlocks().map((block, index, arr) => (
              <div key={block.id} className={`p-3 rounded-md ${themeClasses.highlight}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={block.type}
                    onChange={(e) => updateContentBlock(index, { type: e.target.value as 'text' | 'image' })}
                    className={`${themeClasses.input} text-sm`}
                  >
                    <option value="text">テキスト</option>
                    <option value="image">画像</option>
                  </select>
                  <span className={`text-xs ${themeClasses.text.secondary}`}>表示位置:</span>
                  <select
                    value={block.anchor}
                    onChange={(e) => updateContentBlock(index, { anchor: e.target.value })}
                    className={`${themeClasses.input} text-sm`}
                  >
                    {(contentBlockAnchors.some(a => a.value === block.anchor)
                      ? contentBlockAnchors
                      : [{ value: block.anchor, label: `（現在は存在しない項目: ${block.anchor}）` }, ...contentBlockAnchors]
                    ).map(a => (
                      <option key={a.value} value={a.value}>{a.label}</option>
                    ))}
                  </select>
                  <select
                    value={block.position}
                    onChange={(e) => updateContentBlock(index, { position: e.target.value as 'above' | 'below' })}
                    className={`${themeClasses.input} text-sm`}
                  >
                    <option value="above">の上</option>
                    <option value="below">の下</option>
                  </select>
                  <div className="flex space-x-1 ml-auto shrink-0">
                    <button
                      type="button"
                      onClick={() => moveContentBlock(index, 'up')}
                      disabled={index === 0}
                      title="上へ"
                      className={`p-1.5 rounded ${index === 0 ? 'opacity-30 cursor-not-allowed' : ''} ${themeClasses.text.secondary} ${theme === 'light' ? 'hover:bg-white' : 'hover:bg-gray-700'}`}
                    >
                      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" /></svg>
                    </button>
                    <button
                      type="button"
                      onClick={() => moveContentBlock(index, 'down')}
                      disabled={index === arr.length - 1}
                      title="下へ"
                      className={`p-1.5 rounded ${index === arr.length - 1 ? 'opacity-30 cursor-not-allowed' : ''} ${themeClasses.text.secondary} ${theme === 'light' ? 'hover:bg-white' : 'hover:bg-gray-700'}`}
                    >
                      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                    </button>
                    <button
                      type="button"
                      onClick={() => updateContentBlocks(currentContentBlocks().filter((_, i) => i !== index))}
                      title="削除"
                      className={`p-1.5 rounded text-red-400 hover:text-red-300 ${theme === 'light' ? 'hover:bg-white' : 'hover:bg-gray-700'}`}
                    >
                      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                    </button>
                  </div>
                </div>
                {block.type === 'text' ? (
                  <div className="mt-2 space-y-2">
                    <textarea
                      ref={(el) => { blockTextareaRefs.current[block.id] = el; }}
                      value={block.text || ''}
                      onChange={(e) => updateContentBlock(index, { text: e.target.value })}
                      placeholder="表示するテキストを入力してください"
                      rows={3}
                      className={`w-full text-sm rounded-md border px-3 py-2 resize-none focus:outline-none focus:ring-2 focus:ring-cyan-500 ${
                        theme === 'light'
                          ? 'bg-white border-gray-300 text-gray-900 placeholder-gray-400'
                          : 'bg-gray-700 border-gray-600 text-white placeholder-gray-500'
                      }`}
                    />
                    {/* 文字色ツールバー */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`text-xs ${themeClasses.text.secondary} mr-1`}>文字色:</span>
                      {CONTENT_TEXT_COLORS.map((c) => (
                        <button
                          key={c.hex}
                          type="button"
                          title={c.label}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => applyColorToBlockSelection(index, block.id, c.hex)}
                          className="w-5 h-5 rounded-full hover:scale-110 transition-transform"
                          style={{ backgroundColor: c.hex }}
                        />
                      ))}
                      <label
                        title="好きな色を選ぶ"
                        onMouseDown={(e) => e.preventDefault()}
                        className={`w-5 h-5 rounded-full cursor-pointer overflow-hidden border ${theme === 'light' ? 'border-gray-300' : 'border-gray-500'}`}
                        style={{ background: 'conic-gradient(red, yellow, lime, cyan, blue, magenta, red)' }}
                      >
                        <input
                          type="color"
                          className="opacity-0 w-full h-full cursor-pointer"
                          onChange={(e) => applyColorToBlockSelection(index, block.id, e.target.value)}
                        />
                      </label>
                      {(block.text || '').includes('[color=') && (
                        <button
                          type="button"
                          onClick={() => clearBlockColors(index)}
                          className={`px-2 py-0.5 text-xs rounded-md ${themeClasses.button.secondary}`}
                        >
                          色をすべて解除
                        </button>
                      )}
                      <span className={`text-[10px] ${themeClasses.text.tertiary} w-full`}>
                        色を変えたい部分をテキスト内で選択してから色を押してください
                      </span>
                    </div>
                    {/* プレビュー */}
                    {(block.text || '').trim() && (
                      <div>
                        <p className={`text-[10px] ${themeClasses.text.tertiary} mb-1`}>フォーム上の表示イメージ:</p>
                        <div
                          className="text-sm rounded border p-3 leading-relaxed"
                          style={{ backgroundColor: '#f7f8fa', borderLeft: '3px solid #c5a059', color: '#333' }}
                          dangerouslySetInnerHTML={{ __html: renderContentTextPreview(block.text || '') }}
                        />
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="mt-2 space-y-2">
                    {block.image_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={block.image_url} alt="設置画像プレビュー" className="max-h-32 rounded-md border" />
                    ) : (
                      <p className={`text-xs ${themeClasses.text.tertiary}`}>画像が未設定です</p>
                    )}
                    <label className={`inline-block px-2 py-1 text-xs rounded-md cursor-pointer ${themeClasses.button.secondary}`}>
                      {uploadingBlockId === block.id ? 'アップロード中…' : (block.image_url ? '画像を変更' : '画像をアップロード')}
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        disabled={uploadingBlockId === block.id}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) handleBlockImageUpload(index, file);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 性別選択機能設定 */}
      <div className={`${themeClasses.card} rounded-lg p-4`}>
        <div className="flex items-center justify-between">
          <div>
            <h3 className={`text-sm font-medium ${themeClasses.text.primary} flex items-center`}>
              🧑‍🤝‍🧑 性別選択機能
            </h3>
            <p className={`text-xs ${themeClasses.text.secondary} mt-1`}>
              お客様に性別を選択してもらい、メニューを性別で絞り込む
            </p>
          </div>
          <label className="relative inline-flex items-center cursor-pointer">
            <input
              type="checkbox"
              checked={form.config?.gender_selection?.enabled || false}
              onChange={(e) => {
                const updatedForm = {
                  ...form,
                  config: {
                    ...form.config,
                    gender_selection: {
                      enabled: e.target.checked,
                      required: form.config?.gender_selection?.required || false,
                      options: form.config?.gender_selection?.options || [
                        { value: 'male', label: '男性' },
                        { value: 'female', label: '女性' }
                      ]
                    }
                  }
                };
                onUpdate(updatedForm);
              }}
              className="sr-only"
            />
            <div className={`w-11 h-6 rounded-full transition-colors ${
              form.config?.gender_selection?.enabled 
                ? themeClasses.toggle.enabled
                : themeClasses.toggle.disabled
            }`}>
              <div className={`w-5 h-5 bg-white rounded-full shadow-md transform transition-transform ${
                form.config?.gender_selection?.enabled 
                  ? 'translate-x-5' 
                  : 'translate-x-0'
              } mt-0.5 ml-0.5`}></div>
            </div>
          </label>
        </div>
        
        {form.config?.gender_selection?.enabled && (
          <div className={`mt-3 pt-3 border-t ${themeClasses.divider}`}>
            <label className="flex items-center text-sm">
              <input
                type="checkbox"
                checked={form.config?.gender_selection?.required || false}
                onChange={(e) => {
                  const updatedForm = {
                    ...form,
                    config: {
                      ...form.config,
                      gender_selection: {
                        ...form.config?.gender_selection,
                        required: e.target.checked
                      }
                    }
                  };
                  onUpdate(updatedForm);
                }}
                className={`h-4 w-4 text-[rgb(244,144,49)] focus:ring-[rgb(244,144,49)] rounded mr-2 ${theme === 'dark' ? 'bg-gray-700 border-gray-600' : 'bg-white border-gray-300'}`}
              />
              <span className={themeClasses.text.primary}>性別選択を必須にする</span>
            </label>
            <div className={`mt-2 p-2 rounded text-xs ${themeClasses.highlight}`}>
              ✅ メニュー編集時に「性別フィルター」設定が表示されます
            </div>
          </div>
        )}
      </div>

      {/* 前回と同じメニューで予約する設定 */}
      <div className={`mb-6 p-4 ${themeClasses.card} rounded-lg`}>
        <div className="flex items-center justify-between">
          <div className="flex-1">
            <h3 className={`text-sm font-medium ${themeClasses.text.primary}`}>
              🔁 前回と同じメニューで予約するボタン
            </h3>
            <p className={`text-xs ${themeClasses.text.secondary} mt-1`}>
              フォーム上部に「前回と同じメニューで予約する」ボタンを表示
            </p>
          </div>
          <label className="relative inline-flex items-center cursor-pointer">
            <input
              type="checkbox"
              checked={form.config?.ui_settings?.show_repeat_booking || false}
              onChange={(e) => {
                const updatedForm = {
                  ...form,
                  config: {
                    ...form.config,
                    ui_settings: {
                      ...form.config?.ui_settings,
                      show_repeat_booking: e.target.checked
                    }
                  }
                };
                onUpdate(updatedForm);
              }}
              className="sr-only"
            />
            <div className={`w-11 h-6 rounded-full transition-colors ${
              form.config?.ui_settings?.show_repeat_booking 
                ? themeClasses.toggle.enabled
                : themeClasses.toggle.disabled
            }`}>
              <div className={`w-5 h-5 bg-white rounded-full shadow-md transform transition-transform ${
                form.config?.ui_settings?.show_repeat_booking 
                  ? 'translate-x-5' 
                  : 'translate-x-0'
              } mt-0.5 ml-0.5`}></div>
            </div>
          </label>
        </div>
        
        {form.config?.ui_settings?.show_repeat_booking && (
          <div className={`mt-3 pt-3 border-t ${themeClasses.divider}`}>
            <div className={`p-2 rounded text-xs ${themeClasses.highlight}`}>
              ✅ お客様が以前選択したメニューを自動で復元できます
            </div>
          </div>
        )}
      </div>

      {/* ご来店回数選択設定 */}
      <div className={`mb-6 p-4 ${themeClasses.card} rounded-lg`}>
        <div className="flex items-center justify-between">
          <div className="flex-1">
            <h3 className={`text-sm font-medium ${themeClasses.text.primary}`}>
              🔢 ご来店回数選択
            </h3>
            <p className={`text-xs ${themeClasses.text.secondary} mt-1`}>
              お客様に来店回数を選択してもらう（初回、2回目以降など）
            </p>
          </div>
          <label className="relative inline-flex items-center cursor-pointer">
            <input
              type="checkbox"
              checked={form.config?.visit_count_selection?.enabled || false}
              onChange={(e) => {
                const updatedForm = {
                  ...form,
                  config: {
                    ...form.config,
                    visit_count_selection: {
                      enabled: e.target.checked,
                      required: form.config?.visit_count_selection?.required || false,
                      options: form.config?.visit_count_selection?.options || [
                        { value: 'first', label: '初回' },
                        { value: 'second', label: '2回目' },
                        { value: 'third_or_more', label: '3回目以降' }
                      ]
                    }
                  }
                };
                onUpdate(updatedForm);
              }}
              className="sr-only"
            />
            <div className={`w-11 h-6 rounded-full transition-colors ${
              form.config?.visit_count_selection?.enabled 
                ? themeClasses.toggle.enabled
                : themeClasses.toggle.disabled
            }`}>
              <div className={`w-5 h-5 bg-white rounded-full shadow-md transform transition-transform ${
                form.config?.visit_count_selection?.enabled 
                  ? 'translate-x-5' 
                  : 'translate-x-0'
              } mt-0.5 ml-0.5`}></div>
            </div>
          </label>
        </div>
        
        {form.config?.visit_count_selection?.enabled && (
          <div className={`mt-3 pt-3 border-t ${themeClasses.divider}`}>
            <label className="flex items-center text-sm">
              <input
                type="checkbox"
                checked={form.config?.visit_count_selection?.required || false}
                onChange={(e) => {
                  const updatedForm = {
                    ...form,
                    config: {
                      ...form.config,
                      visit_count_selection: {
                        ...form.config?.visit_count_selection,
                        required: e.target.checked
                      }
                    }
                  };
                  onUpdate(updatedForm);
                }}
                className={`h-4 w-4 text-orange-600 focus:ring-orange-500 rounded mr-2 ${
                  theme === 'light' 
                    ? 'bg-gray-100 border-gray-300' 
                    : 'bg-gray-700 border-gray-600'
                }`}
              />
              <span className={themeClasses.text.secondary}>来店回数選択を必須にする</span>
            </label>
            <label className="flex items-center text-sm mt-2">
              <input
                type="checkbox"
                checked={form.config?.visit_count_selection?.hide_menu_until_selected !== false}
                onChange={(e) => {
                  onUpdate({
                    ...form,
                    config: {
                      ...form.config,
                      visit_count_selection: {
                        ...form.config?.visit_count_selection,
                        hide_menu_until_selected: e.target.checked
                      }
                    }
                  });
                }}
                className={`h-4 w-4 text-orange-600 focus:ring-orange-500 rounded mr-2 ${
                  theme === 'light'
                    ? 'bg-gray-100 border-gray-300'
                    : 'bg-gray-700 border-gray-600'
                }`}
              />
              <span className={themeClasses.text.secondary}>選択するまでカテゴリーとメニューは非表示にする</span>
            </label>
            <p className={`text-xs ${themeClasses.text.tertiary} ml-6`}>
              ONにすると、お客様が来店回数の選択肢をタップするまでカテゴリーとメニューを隠し、タップしたら表示します（既定 ON）。
            </p>

            {/* 見出しの文言（フォームのバナー・ご予約内容・LINE メッセージに使う） */}
            <div className="mt-3">
              <label className={`block text-xs ${themeClasses.text.secondary} mb-1`}>項目の見出し（空欄 = 「ご来店回数」）</label>
              <input
                type="text"
                value={form.config?.visit_count_selection?.label || ''}
                maxLength={30}
                onChange={(e) => {
                  onUpdate({
                    ...form,
                    config: {
                      ...form.config,
                      visit_count_selection: {
                        ...form.config?.visit_count_selection,
                        label: e.target.value
                      }
                    }
                  });
                }}
                placeholder="例: ご利用回数 / 来院回数 / ご来店は何回目ですか？"
                className={`w-full ${themeClasses.input} text-sm`}
              />
              <p className={`text-xs ${themeClasses.text.tertiary} mt-1`}>
                予約フォームの項目名、ご予約内容の表示、LINE メッセージの《見出し》、メール・管理画面の項目名に使われます。
              </p>
            </div>

            {/* 選択肢の編集（ボタン名・追加時間・メニュー表示設定） */}
            <div className="mt-3 space-y-2">
              <div className="flex items-center justify-between">
                <p className={`text-xs ${themeClasses.text.secondary}`}>
                  選択肢（ボタン名 / 追加時間 / 選択時のメニュー表示）
                </p>
                <button
                  type="button"
                  onClick={() => updateVisitOptions([
                    ...currentVisitOptions(),
                    { value: `visit_${Math.random().toString(36).slice(2, 9)}`, label: '', hidden_menu_ids: [], hidden_option_ids: [] }
                  ])}
                  className={`px-2 py-1 text-xs rounded-md shrink-0 ${themeClasses.button.secondary}`}
                >
                  ＋ 選択肢を追加
                </button>
              </div>
              {currentVisitOptions().map((opt, index, arr) => (
                <div key={opt.value} className={`p-3 rounded-md ${themeClasses.highlight}`}>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                    <input
                      type="text"
                      value={opt.label}
                      onChange={(e) => updateVisitOption(index, { label: e.target.value })}
                      placeholder="ボタン名（例: 初回）"
                      className={`${themeClasses.input} text-sm flex-1 min-w-0`}
                    />
                    <div className="flex items-center gap-1 shrink-0">
                      <span className={`text-xs ${themeClasses.text.secondary}`}>追加時間 ＋</span>
                      <input
                        type="number"
                        min={0}
                        max={600}
                        step={5}
                        value={opt.duration ?? 0}
                        onChange={(e) => {
                          const v = parseInt(e.target.value);
                          updateVisitOption(index, { duration: Number.isFinite(v) && v > 0 ? v : undefined });
                        }}
                        className={`${themeClasses.input} text-sm w-20`}
                      />
                      <span className={`text-xs ${themeClasses.text.secondary}`}>分</span>
                    </div>
                    <div className="flex space-x-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => moveVisitOption(index, 'up')}
                        disabled={index === 0}
                        title="上へ"
                        className={`p-1.5 rounded ${index === 0 ? 'opacity-30 cursor-not-allowed' : ''} ${themeClasses.text.secondary} ${theme === 'light' ? 'hover:bg-white' : 'hover:bg-gray-700'}`}
                      >
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" /></svg>
                      </button>
                      <button
                        type="button"
                        onClick={() => moveVisitOption(index, 'down')}
                        disabled={index === arr.length - 1}
                        title="下へ"
                        className={`p-1.5 rounded ${index === arr.length - 1 ? 'opacity-30 cursor-not-allowed' : ''} ${themeClasses.text.secondary} ${theme === 'light' ? 'hover:bg-white' : 'hover:bg-gray-700'}`}
                      >
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                      </button>
                      <button
                        type="button"
                        onClick={() => updateVisitOptions(currentVisitOptions().filter((_, i) => i !== index))}
                        disabled={arr.length <= 1}
                        title="削除"
                        className={`p-1.5 rounded text-red-400 hover:text-red-300 ${arr.length <= 1 ? 'opacity-30 cursor-not-allowed' : ''} ${theme === 'light' ? 'hover:bg-white' : 'hover:bg-gray-700'}`}
                      >
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                      </button>
                    </div>
                  </div>
                  <div className="mt-2 flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setVisitMenuModalIndex(index)}
                      className={`px-2 py-1 text-xs rounded-md ${themeClasses.button.secondary}`}
                    >
                      メニューオプション設定
                      {((opt.hidden_menu_ids?.length || 0) + (opt.hidden_option_ids?.length || 0)) > 0
                        ? `（${(opt.hidden_menu_ids?.length || 0) + (opt.hidden_option_ids?.length || 0)}件 非表示中）`
                        : ''}
                    </button>
                    <button
                      type="button"
                      onClick={() => setVisitCustomFieldModalIndex(index)}
                      className={`px-2 py-1 text-xs rounded-md ${themeClasses.button.secondary}`}
                    >
                      カスタムフィールド表示設定
                      {(opt.hidden_custom_field_ids?.length || 0) > 0
                        ? `（${opt.hidden_custom_field_ids!.length}件 非表示中）`
                        : ''}
                    </button>
                    {(opt.duration ?? 0) > 0 && (
                      <span className={`text-xs ${themeClasses.text.tertiary}`}>
                        選択時に所要時間へ ＋{opt.duration}分（どのメニューでも。カレンダーの予定の長さに反映）
                      </span>
                    )}
                  </div>
                  <VisitCategoryDurationEditor
                    value={opt.category_durations}
                    categories={(form.config?.menu_structure?.categories || []).map((c) => ({ id: c.id, name: c.display_name || c.name }))}
                    onChange={(category_durations) => updateVisitOption(index, { category_durations })}
                    theme={theme}
                  />
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* クーポン利用有無設定 */}
      <div className={`mb-6 p-4 ${themeClasses.card} rounded-lg`}>
        <div className="flex items-center justify-between">
          <div className="flex-1">
            <h3 className={`text-sm font-medium ${themeClasses.text.primary}`}>
              🎫 クーポン利用有無
            </h3>
            <p className={`text-xs ${themeClasses.text.secondary} mt-1`}>
              お客様にクーポン利用の有無を確認する
            </p>
          </div>
          <label className="relative inline-flex items-center cursor-pointer">
            <input
              type="checkbox"
              checked={form.config?.coupon_selection?.enabled || false}
              onChange={(e) => {
                const updatedForm = {
                  ...form,
                  config: {
                    ...form.config,
                    coupon_selection: {
                      enabled: e.target.checked,
                      coupon_name: form.config?.coupon_selection?.coupon_name,
                      options: form.config?.coupon_selection?.options || [
                        { value: 'use' as const, label: 'クーポン利用あり' },
                        { value: 'not_use' as const, label: 'クーポン利用なし' }
                      ]
                    }
                  }
                };
                onUpdate(updatedForm);
              }}
              className="sr-only"
            />
            <div className={`w-11 h-6 rounded-full transition-colors ${
              form.config?.coupon_selection?.enabled 
                ? themeClasses.toggle.enabled
                : themeClasses.toggle.disabled
            }`}>
              <div className={`w-5 h-5 bg-white rounded-full shadow-md transform transition-transform ${
                form.config?.coupon_selection?.enabled 
                  ? 'translate-x-5' 
                  : 'translate-x-0'
              } mt-0.5 ml-0.5`}></div>
            </div>
          </label>
        </div>
        
        {form.config?.coupon_selection?.enabled && (
          <div className={`mt-3 pt-3 border-t ${themeClasses.divider}`}>
            <div className="mb-3">
              <label className={`block text-sm font-medium ${themeClasses.text.secondary} mb-1`}>
                クーポン名（オプション）
              </label>
              <input
                type="text"
                value={form.config?.coupon_selection?.coupon_name || ''}
                onChange={(e) => {
                  const updatedForm = {
                    ...form,
                    config: {
                      ...form.config,
                      coupon_selection: {
                        ...form.config?.coupon_selection,
                        enabled: form.config?.coupon_selection?.enabled || false,
                        coupon_name: e.target.value,
                        options: form.config?.coupon_selection?.options || []
                      }
                    }
                  };
                  onUpdate(updatedForm);
                }}
                placeholder="例：2周年記念クーポン"
                className={themeClasses.input}
              />
            </div>
            <div className={`p-2 ${themeClasses.highlight} rounded text-xs ${theme === 'light' ? 'text-[rgb(244,144,49)]' : 'text-cyan-300'}`}>
              ✅ 「クーポン利用あり」「クーポン利用なし」の選択肢を表示
            </div>
          </div>
        )}
      </div>

      {/* カスタムフィールド設定 */}
      <div className={`mb-6 p-4 ${themeClasses.card} rounded-lg`}>
        <div className="flex justify-between items-center mb-4">
          <div>
            <h3 className={`text-sm font-medium ${themeClasses.text.primary}`}>
              📝 カスタムフィールド
            </h3>
            <p className={`text-xs ${themeClasses.text.secondary} mt-1`}>
              メニュー選択の後に表示される追加の質問項目を設定できます
            </p>
          </div>
          <button
            onClick={() => {
              const currentFields = form.config?.custom_fields || [];
              const newField = {
                id: Math.random().toString(36).substr(2, 9),
                type: 'text' as const,
                title: '新しい項目',
                required: false
              };
              const updatedForm = {
                ...form,
                config: {
                  ...form.config,
                  custom_fields: [...currentFields, newField]
                }
              };
              onUpdate(updatedForm);
            }}
            className={`px-3 py-1.5 rounded-md text-sm flex items-center space-x-1 ${themeClasses.button.primary}`}
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
            <span>項目を追加</span>
          </button>
        </div>

        <div className="space-y-3">
          {(form.config?.custom_fields || []).map((field, index) => (
            <div key={field.id} className={`${themeClasses.card} border rounded-lg p-3`}>
              <div className="flex justify-between items-start mb-3">
                <div className="flex items-center space-x-2 flex-1">
                  <span className={`${themeClasses.badge} px-2 py-1 rounded text-xs`}>
                    {index + 1}
                  </span>
                  <textarea
                    rows={2}
                    value={field.title}
                    onChange={(e) => {
                      const currentFields = [...(form.config?.custom_fields || [])];
                      currentFields[index] = { ...currentFields[index], title: e.target.value };
                      const updatedForm = {
                        ...form,
                        config: {
                          ...form.config,
                          custom_fields: currentFields
                        }
                      };
                      onUpdate(updatedForm);
                    }}
                    className={`flex-1 ${themeClasses.input} text-sm resize-y`}
                    placeholder="項目名（Enterで改行できます。改行はフォームの表示にそのまま反映されます）"
                  />
                </div>
                <div className="flex items-center space-x-1 ml-2">
                  <button
                    onClick={() => {
                      if (index > 0) {
                        const currentFields = [...(form.config?.custom_fields || [])];
                        [currentFields[index - 1], currentFields[index]] = [currentFields[index], currentFields[index - 1]];
                        const updatedForm = {
                          ...form,
                          config: {
                            ...form.config,
                            custom_fields: currentFields
                          }
                        };
                        onUpdate(updatedForm);
                      }
                    }}
                    disabled={index === 0}
                    className={`${themeClasses.text.secondary} hover:${themeClasses.text.primary} disabled:opacity-30`}
                  >
                    ↑
                  </button>
                  <button
                    onClick={() => {
                      if (index < (form.config?.custom_fields || []).length - 1) {
                        const currentFields = [...(form.config?.custom_fields || [])];
                        [currentFields[index], currentFields[index + 1]] = [currentFields[index + 1], currentFields[index]];
                        const updatedForm = {
                          ...form,
                          config: {
                            ...form.config,
                            custom_fields: currentFields
                          }
                        };
                        onUpdate(updatedForm);
                      }
                    }}
                    disabled={index === (form.config?.custom_fields || []).length - 1}
                    className={`${themeClasses.text.secondary} hover:${themeClasses.text.primary} disabled:opacity-30`}
                  >
                    ↓
                  </button>
                  <button
                    onClick={() => {
                      if (confirm('この項目を削除してもよろしいですか？')) {
                        const currentFields = [...(form.config?.custom_fields || [])];
                        currentFields.splice(index, 1);
                        const updatedForm = {
                          ...form,
                          config: {
                            ...form.config,
                            custom_fields: currentFields
                          }
                        };
                        onUpdate(updatedForm);
                      }
                    }}
                    className={`text-red-400 hover:text-red-300 ml-2`}
                  >
                    ×
                  </button>
                </div>
              </div>

              {/* 表示位置の変更 */}
              <div className="mb-3">
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setPlacementEditFieldId(placementEditFieldId === field.id ? null : field.id)}
                    className={`px-2 py-1 text-xs rounded-md ${themeClasses.button.secondary}`}
                  >
                    表示位置を変える
                  </button>
                  <span className={`text-xs ${themeClasses.text.tertiary}`}>
                    {field.placement
                      ? `現在: ${(placementAnchors.find(a => a.value === field.placement?.anchor)?.label) || field.placement.anchor} の${field.placement.position === 'below' ? '下' : '上'}`
                      : '現在: 標準の位置（メニューの前）'}
                  </span>
                </div>
                {placementEditFieldId === field.id && (
                  <div className="mt-2 flex items-center gap-2 flex-wrap">
                    <select
                      value={field.placement?.anchor || ''}
                      onChange={(e) => updateCustomFieldPlacement(
                        index,
                        e.target.value
                          ? { anchor: e.target.value, position: field.placement?.position || 'above' }
                          : undefined
                      )}
                      className={`${themeClasses.input} text-sm`}
                    >
                      <option value="">標準の位置</option>
                      {placementAnchors.map(a => (
                        <option key={a.value} value={a.value}>{a.label}</option>
                      ))}
                    </select>
                    <select
                      value={field.placement?.position || 'above'}
                      disabled={!field.placement}
                      onChange={(e) => {
                        if (field.placement) {
                          updateCustomFieldPlacement(index, { anchor: field.placement.anchor, position: e.target.value as 'above' | 'below' });
                        }
                      }}
                      className={`${themeClasses.input} text-sm`}
                    >
                      <option value="above">の上</option>
                      <option value="below">の下</option>
                    </select>
                  </div>
                )}
              </div>

              {/* 説明テキスト（フォーム上では質問名の下に表示） */}
              <div className="mb-3 space-y-2">
                <label className={`block text-xs ${themeClasses.text.secondary}`}>説明テキスト（任意・質問名の下に表示されます）</label>
                <textarea
                  ref={(el) => { fieldDescTextareaRefs.current[field.id] = el; }}
                  value={field.description || ''}
                  onChange={(e) => updateCustomFieldAt(index, { description: e.target.value })}
                  placeholder="例: 当てはまるものをお選びください"
                  rows={2}
                  className={`w-full text-sm rounded-md border px-3 py-2 resize-none focus:outline-none focus:ring-2 focus:ring-cyan-500 ${
                    theme === 'light'
                      ? 'bg-white border-gray-300 text-gray-900 placeholder-gray-400'
                      : 'bg-gray-700 border-gray-600 text-white placeholder-gray-500'
                  }`}
                />
                {(field.description || '').trim() && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`text-xs ${themeClasses.text.secondary} mr-1`}>文字色:</span>
                    {CONTENT_TEXT_COLORS.map((c) => (
                      <button
                        key={c.hex}
                        type="button"
                        title={c.label}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => applyColorToFieldDesc(index, field.id, c.hex)}
                        className="w-5 h-5 rounded-full hover:scale-110 transition-transform"
                        style={{ backgroundColor: c.hex }}
                      />
                    ))}
                    <label
                      title="好きな色を選ぶ"
                      onMouseDown={(e) => e.preventDefault()}
                      className={`w-5 h-5 rounded-full cursor-pointer overflow-hidden border ${theme === 'light' ? 'border-gray-300' : 'border-gray-500'}`}
                      style={{ background: 'conic-gradient(red, yellow, lime, cyan, blue, magenta, red)' }}
                    >
                      <input
                        type="color"
                        className="opacity-0 w-full h-full cursor-pointer"
                        onChange={(e) => applyColorToFieldDesc(index, field.id, e.target.value)}
                      />
                    </label>
                    {(field.description || '').includes('[color=') && (
                      <button
                        type="button"
                        onClick={() => clearFieldDescColors(index)}
                        className={`px-2 py-0.5 text-xs rounded-md ${themeClasses.button.secondary}`}
                      >
                        色をすべて解除
                      </button>
                    )}
                    <span className={`text-[10px] ${themeClasses.text.tertiary} w-full`}>
                      色を変えたい部分をテキスト内で選択してから色を押してください
                    </span>
                  </div>
                )}
                {(field.description || '').trim() && (
                  <div>
                    <p className={`text-[10px] ${themeClasses.text.tertiary} mb-1`}>フォーム上の表示イメージ:</p>
                    <div
                      className="text-sm rounded border p-3 leading-relaxed"
                      style={{ backgroundColor: '#f7f8fa', color: '#333' }}
                      dangerouslySetInnerHTML={{ __html: renderContentTextPreview(field.description || '') }}
                    />
                  </div>
                )}
              </div>

              {/* リンクボタン（フォーム上では回答欄の下に表示） */}
              <div className="mb-3">
                <label className={`block text-xs ${themeClasses.text.secondary} mb-1`}>リンクボタン（任意・回答欄の下に表示されます）</label>
                {(field.link_buttons || []).map((btn, btnIndex) => (
                  <div key={btn.id || btnIndex} className="flex items-center gap-2 mb-2">
                    <input
                      type="text"
                      value={btn.label}
                      onChange={(e) => {
                        const next = [...(field.link_buttons || [])];
                        next[btnIndex] = { ...next[btnIndex], label: e.target.value };
                        updateCustomFieldAt(index, { link_buttons: next });
                      }}
                      placeholder="ボタン名"
                      className={`${themeClasses.input} text-sm w-1/3 min-w-0`}
                    />
                    <input
                      type="text"
                      value={btn.url}
                      onChange={(e) => {
                        const next = [...(field.link_buttons || [])];
                        next[btnIndex] = { ...next[btnIndex], url: e.target.value };
                        updateCustomFieldAt(index, { link_buttons: next });
                      }}
                      placeholder="https://example.com または tel:0312345678"
                      className={`${themeClasses.input} text-sm flex-1 min-w-0`}
                    />
                    <button
                      type="button"
                      onClick={() => updateCustomFieldAt(index, { link_buttons: (field.link_buttons || []).filter((_, i) => i !== btnIndex) })}
                      className="text-red-400 hover:text-red-300 flex-shrink-0"
                    >
                      ×
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => updateCustomFieldAt(index, {
                    link_buttons: [...(field.link_buttons || []), { id: `cflink_${Date.now()}`, label: '', url: '' }]
                  })}
                  className={`text-sm ${theme === 'light' ? 'text-[rgb(244,144,49)] hover:text-[rgb(220,125,35)]' : 'text-cyan-400 hover:text-cyan-300'}`}
                >
                  + ボタンを追加
                </button>
                <p className={`text-[10px] ${themeClasses.text.tertiary} mt-1`}>
                  リンク先は https:// / tel: / mailto: で始まるものが使えます
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-3">
                <div>
                  <label className={`block text-xs ${themeClasses.text.secondary} mb-1`}>回答タイプ</label>
                  <select
                    value={choiceTypeKey(field.type, field.choice_style)}
                    onChange={(e) => {
                      const currentFields = [...(form.config?.custom_fields || [])];
                      // 単一 / 複数選択は「ボタン式 / チェックボックス式」をキーで表し、type と choice_style に分けて保存する
                      const parsed = parseChoiceTypeKey(e.target.value);
                      const newType = parsed.type as NonNullable<Form['config']['custom_fields']>[number]['type'];
                      const needsOptions = newType === 'radio' || newType === 'checkbox' || newType === 'select';
                      currentFields[index] = {
                        ...currentFields[index],
                        type: newType,
                        choice_style: parsed.choice_style,
                        options: needsOptions ? (currentFields[index].options || [{ label: '', value: '' }]) : undefined
                      };
                      const updatedForm = {
                        ...form,
                        config: {
                          ...form.config,
                          custom_fields: currentFields
                        }
                      };
                      onUpdate(updatedForm);
                    }}
                    className={`w-full ${themeClasses.input} text-sm`}
                  >
                    <option value="text">テキスト入力 (1行)</option>
                    <option value="textarea">テキスト入力 (複数行)</option>
                    <option value="date">日付選択</option>
                    <option value="datetime">日時選択</option>
                    <option value="birthday">誕生日選択</option>
                    <option value="address">住所入力</option>
                    <option value="select">ドロップダウン選択</option>
                    {CHOICE_TYPE_SELECT_OPTIONS.map((o) => (
                      <option key={o.key} value={o.key}>{o.label}</option>
                    ))}
                  </select>
                  {isCheckboxStyle(field) && (
                    <div className="flex items-center gap-2 mt-1">
                      <span className={`text-xs ${themeClasses.text.secondary} whitespace-nowrap`}>チェックボックスの大きさ</span>
                      <select
                        value={resolveChoiceSize(field)}
                        onChange={(e) => updateCustomFieldAt(index, { choice_size: e.target.value as ChoiceSize })}
                        className={`${themeClasses.input} text-sm w-24`}
                      >
                        {CHOICE_SIZE_OPTIONS.map((s) => (
                          <option key={s.value} value={s.value}>{s.label}</option>
                        ))}
                      </select>
                      <span className={`text-[10px] ${themeClasses.text.tertiary}`}>1 列で表示。行全体をタップで選べます</span>
                    </div>
                  )}
                </div>
                <div className="flex items-center mt-6 gap-4 flex-wrap">
                  <label className="flex items-center space-x-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={field.required}
                      onChange={(e) => {
                        const currentFields = [...(form.config?.custom_fields || [])];
                        currentFields[index] = { ...currentFields[index], required: e.target.checked };
                        const updatedForm = {
                          ...form,
                          config: {
                            ...form.config,
                            custom_fields: currentFields
                          }
                        };
                        onUpdate(updatedForm);
                      }}
                      className={`h-4 w-4 text-blue-600 focus:ring-blue-500 rounded ${
                        theme === 'light'
                          ? 'bg-gray-100 border-gray-300'
                          : 'bg-gray-700 border-gray-600'
                      }`}
                    />
                    <span className={`text-sm ${themeClasses.text.secondary}`}>必須項目にする</span>
                  </label>
                  <label
                    className="flex items-center space-x-2 cursor-pointer"
                    title="入力・選択した内容をお客様の端末（ブラウザ）に保存し、次回フォームを開いたときに復元します。データは端末内にのみ保存され、他のお客様に表示されることはありません。"
                  >
                    <input
                      type="checkbox"
                      checked={field.restore_enabled === true}
                      onChange={(e) => {
                        const currentFields = [...(form.config?.custom_fields || [])];
                        currentFields[index] = { ...currentFields[index], restore_enabled: e.target.checked };
                        const updatedForm = {
                          ...form,
                          config: {
                            ...form.config,
                            custom_fields: currentFields
                          }
                        };
                        onUpdate(updatedForm);
                      }}
                      className={`h-4 w-4 text-blue-600 focus:ring-blue-500 rounded ${
                        theme === 'light'
                          ? 'bg-gray-100 border-gray-300'
                          : 'bg-gray-700 border-gray-600'
                      }`}
                    />
                    <span className={`text-sm ${themeClasses.text.secondary}`}>復元機能をオンにする</span>
                  </label>
                </div>
              </div>

              {/* 項目に添える画像（質問名の上 / 質問名と入力欄の間 / 入力欄の下） */}
              <div className={`mb-3 p-3 rounded border ${theme === 'light' ? 'bg-gray-50 border-gray-200' : 'bg-gray-900/50 border-gray-700'}`}>
                <label className={`block text-xs ${themeClasses.text.secondary} mb-2`}>画像（任意）</label>
                {field.image_url ? (
                  <div className="flex items-center gap-3">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={field.image_url} alt="" className="h-16 w-auto rounded border border-gray-300" />
                    <button
                      type="button"
                      onClick={() => updateCustomFieldAt(index, { image_url: undefined })}
                      className="text-sm text-red-400 hover:text-red-300"
                    >
                      画像を削除
                    </button>
                  </div>
                ) : (
                  <input
                    type="file"
                    accept="image/*"
                    disabled={uploadingCustomFieldId === field.id}
                    className={`text-sm ${themeClasses.text.secondary}`}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleCustomFieldImageUpload(index, file);
                      e.target.value = '';
                    }}
                  />
                )}
                {uploadingCustomFieldId === field.id && (
                  <p className={`text-xs ${themeClasses.text.tertiary} mt-1`}>アップロード中...</p>
                )}
                <div className="mt-2 flex items-center gap-2">
                  <span className={`text-xs ${themeClasses.text.secondary}`}>表示位置</span>
                  <select
                    value={field.image_position || 'above'}
                    onChange={(e) => updateCustomFieldAt(index, { image_position: e.target.value as 'above' | 'middle' | 'below' })}
                    className={`${themeClasses.input} text-sm`}
                  >
                    <option value="above">質問名の上</option>
                    <option value="middle">質問名と入力欄の間</option>
                    <option value="below">入力欄の下</option>
                  </select>
                </div>
              </div>

              {/* フォームを開いたときは非表示 + 表示トリガー */}
              <div className={`mb-3 p-3 rounded border ${theme === 'light' ? 'bg-gray-50 border-gray-200' : 'bg-gray-900/50 border-gray-700'}`}>
                <label className="flex items-center space-x-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={field.hidden_by_default === true}
                    onChange={(e) => updateCustomFieldAt(index, {
                      hidden_by_default: e.target.checked,
                      show_triggers: e.target.checked ? (field.show_triggers || []) : undefined,
                      show_triggers_mode: e.target.checked ? field.show_triggers_mode : undefined,
                    })}
                    className={`h-4 w-4 text-blue-600 focus:ring-blue-500 rounded ${theme === 'light' ? 'bg-gray-100 border-gray-300' : 'bg-gray-700 border-gray-600'}`}
                  />
                  <span className={`text-sm ${themeClasses.text.secondary}`}>フォームを開いたときは非表示にする</span>
                </label>
                {field.hidden_by_default === true && (
                  <div className="mt-3 space-y-2">
                    <p className={`text-xs font-medium ${themeClasses.text.primary}`}>何をトリガーにして表示されるようにしますか？</p>
                    <p className={`text-[10px] ${themeClasses.text.tertiary}`}>
                      非表示の間は必須チェック・送信内容の対象になりません。ご来店回数の「カスタムフィールド表示設定」で非表示にした選択肢では表示されません。
                      「カスタム項目の選択肢」をトリガーにした場合、その項目自体が非表示のときは成立しません。
                    </p>
                    {(field.show_triggers || []).map((trigger, tIndex) => {
                      const valueOptions = getTriggerValueOptions(trigger.type, field.id);
                      const isCustomFieldTrigger = trigger.type === 'custom_field';
                      return (
                        <div key={tIndex} className="flex items-center gap-2 flex-wrap">
                          <select
                            value={trigger.type}
                            onChange={(e) => {
                              const next = [...(field.show_triggers || [])];
                              next[tIndex] = { type: e.target.value as TriggerType, value: '' };
                              updateCustomFieldAt(index, { show_triggers: next });
                            }}
                            className={`${themeClasses.input} text-sm`}
                          >
                            {TRIGGER_TYPE_LABELS.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                          </select>
                          <span className={`text-xs ${themeClasses.text.secondary}`}>で</span>
                          <select
                            value={isCustomFieldTrigger ? (trigger.field_id ? customFieldTriggerKey(trigger) : '') : trigger.value}
                            onChange={(e) => {
                              const next = [...(field.show_triggers || [])];
                              if (isCustomFieldTrigger) {
                                const sep = e.target.value.indexOf(CUSTOM_FIELD_TRIGGER_SEP);
                                next[tIndex] = sep > 0
                                  ? { type: 'custom_field', field_id: e.target.value.slice(0, sep), value: e.target.value.slice(sep + CUSTOM_FIELD_TRIGGER_SEP.length) }
                                  : { type: 'custom_field', value: '' };
                              } else {
                                next[tIndex] = { ...next[tIndex], value: e.target.value };
                              }
                              updateCustomFieldAt(index, { show_triggers: next });
                            }}
                            className={`${themeClasses.input} text-sm flex-1 min-w-0`}
                          >
                            <option value="">選択してください</option>
                            {valueOptions.map(v => <option key={v.value} value={v.value}>{v.label}</option>)}
                          </select>
                          <span className={`text-xs ${themeClasses.text.secondary}`}>が選択されたら表示</span>
                          <button
                            type="button"
                            onClick={() => updateCustomFieldAt(index, { show_triggers: (field.show_triggers || []).filter((_, i) => i !== tIndex) })}
                            className="text-red-400 hover:text-red-300"
                          >
                            ×
                          </button>
                          {valueOptions.length === 0 && (
                            <span className="text-[10px] text-amber-500 w-full">この種別の選択肢がまだ設定されていません</span>
                          )}
                        </div>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => updateCustomFieldAt(index, { show_triggers: [...(field.show_triggers || []), { type: 'visit_count', value: '' }] })}
                      className={`text-sm ${theme === 'light' ? 'text-[rgb(244,144,49)] hover:text-[rgb(220,125,35)]' : 'text-cyan-400 hover:text-cyan-300'}`}
                    >
                      + トリガーを追加
                    </button>
                    {(field.show_triggers || []).length === 0 && (
                      <p className="text-[10px] text-amber-500">トリガーが未設定のため、この項目はフォーム上で常に非表示になります</p>
                    )}
                    {(field.show_triggers || []).length >= 2 && (
                      <div className={`flex flex-wrap items-center gap-4 text-xs ${themeClasses.text.secondary}`}>
                        <label className="flex items-center gap-1 cursor-pointer">
                          <input
                            type="radio"
                            name={`trigger-mode-${field.id}`}
                            checked={field.show_triggers_mode !== 'all'}
                            onChange={() => updateCustomFieldAt(index, { show_triggers_mode: 'any' })}
                          />
                          いずれか 1 つでも選択されていれば表示
                        </label>
                        <label className="flex items-center gap-1 cursor-pointer">
                          <input
                            type="radio"
                            name={`trigger-mode-${field.id}`}
                            checked={field.show_triggers_mode === 'all'}
                            onChange={() => updateCustomFieldAt(index, { show_triggers_mode: 'all' })}
                          />
                          すべて選択されているときだけ表示
                        </label>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {(field.type === 'text' || field.type === 'textarea') && (
                <div className="mb-3">
                  <label className={`block text-xs ${themeClasses.text.secondary} mb-1`}>プレースホルダー（任意）</label>
                  <input
                    type="text"
                    value={field.placeholder || ''}
                    onChange={(e) => {
                      const currentFields = [...(form.config?.custom_fields || [])];
                      currentFields[index] = { ...currentFields[index], placeholder: e.target.value };
                      const updatedForm = {
                        ...form,
                        config: {
                          ...form.config,
                          custom_fields: currentFields
                        }
                      };
                      onUpdate(updatedForm);
                    }}
                    className={`w-full ${themeClasses.input} text-sm`}
                    placeholder="例: ご希望の時間帯を入力してください"
                  />
                </div>
              )}

              {/* ドロップダウン選択: 検索・絞り込み機能（選択肢が多いとき用） */}
              {field.type === 'select' && (
                <div className={`mb-3 p-3 rounded border ${theme === 'light' ? 'bg-gray-50 border-gray-200' : 'bg-gray-900/50 border-gray-700'}`}>
                  <label className="flex items-center space-x-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={field.select_search?.enabled === true}
                      onChange={(e) => updateCustomFieldAt(index, {
                        select_search: e.target.checked
                          ? { enabled: true, unknown_enabled: field.select_search?.unknown_enabled !== false, unknown_label: field.select_search?.unknown_label || '' }
                          : undefined,
                      })}
                      className={`h-4 w-4 text-blue-600 focus:ring-blue-500 rounded ${theme === 'light' ? 'bg-gray-100 border-gray-300' : 'bg-gray-700 border-gray-600'}`}
                    />
                    <span className={`text-sm ${themeClasses.text.secondary}`}>検索・絞り込み機能を使う（選択肢が多いときにおすすめ）</span>
                  </label>
                  <p className={`text-[10px] ${themeClasses.text.tertiary} mt-1 ml-6`}>
                    フォームでは「名前で検索」の入力欄と「あ・か・さ…」の五十音ボタンで選択肢を絞り込めます。
                    漢字で始まる選択肢は、下の各選択肢の「ふりがな」を入れると五十音ボタンでも探せます（名前検索はふりがな無しでも使えます）。
                  </p>
                  {field.select_search?.enabled === true && (
                    <div className="mt-2 ml-6 space-y-2">
                      <label className="flex items-center space-x-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={field.select_search.unknown_enabled !== false}
                          onChange={(e) => updateCustomFieldAt(index, { select_search: { ...field.select_search, enabled: true, unknown_enabled: e.target.checked } })}
                          className={`h-4 w-4 text-blue-600 focus:ring-blue-500 rounded ${theme === 'light' ? 'bg-gray-100 border-gray-300' : 'bg-gray-700 border-gray-600'}`}
                        />
                        <span className={`text-sm ${themeClasses.text.secondary}`}>「不明」を独立したボタンとして表示する（絞り込みに関係なく常に押せる位置に出ます）</span>
                      </label>
                      {field.select_search.unknown_enabled !== false && (
                        <div className="flex items-center gap-2 ml-6 flex-wrap">
                          <span className={`text-xs ${themeClasses.text.secondary} shrink-0`}>ボタンの表示名</span>
                          <input
                            type="text"
                            value={field.select_search.unknown_label || ''}
                            maxLength={SELECT_SEARCH_UNKNOWN_LABEL_MAX}
                            onChange={(e) => updateCustomFieldAt(index, { select_search: { ...field.select_search, enabled: true, unknown_label: e.target.value } })}
                            placeholder={SELECT_SEARCH_DEFAULT_UNKNOWN_LABEL}
                            className={`w-48 ${themeClasses.input} text-sm`}
                          />
                          <span className={`text-[10px] ${themeClasses.text.tertiary}`}>空のときは「{SELECT_SEARCH_DEFAULT_UNKNOWN_LABEL}」。この文言がそのまま回答として送られます</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {(field.type === 'radio' || field.type === 'checkbox' || field.type === 'select') && (
                <div className={`${theme === 'light' ? 'bg-gray-50' : 'bg-gray-900/50'} p-3 rounded border ${theme === 'light' ? 'border-gray-200' : 'border-gray-700'}`}>
                  <label className={`block text-xs ${themeClasses.text.secondary} mb-2`}>選択肢</label>
                  <div className="space-y-2">
                    {(field.options || []).map((opt, optIndex) => (
                      <div key={optIndex} className="flex items-center space-x-2">
                        <input
                          type="text"
                          value={opt.label}
                          onChange={(e) => {
                            const currentFields = [...(form.config?.custom_fields || [])];
                            const newOptions = [...(currentFields[index].options || [])];
                            newOptions[optIndex] = { ...newOptions[optIndex], label: e.target.value, value: e.target.value };
                            currentFields[index] = { ...currentFields[index], options: newOptions };
                            const updatedForm = {
                              ...form,
                              config: {
                                ...form.config,
                                custom_fields: currentFields
                              }
                            };
                            onUpdate(updatedForm);
                          }}
                          className={`flex-1 ${themeClasses.input} text-sm`}
                          placeholder={`選択肢 ${optIndex + 1}`}
                        />
                        {field.type === 'select' && field.select_search?.enabled === true && (
                          <input
                            type="text"
                            value={opt.kana || ''}
                            onChange={(e) => {
                              const currentFields = [...(form.config?.custom_fields || [])];
                              const newOptions = [...(currentFields[index].options || [])];
                              const kana = e.target.value;
                              newOptions[optIndex] = { ...newOptions[optIndex], kana: kana.trim() ? kana : undefined };
                              currentFields[index] = { ...currentFields[index], options: newOptions };
                              onUpdate({ ...form, config: { ...form.config, custom_fields: currentFields } });
                            }}
                            title="ふりがな（任意）。五十音ボタンでの絞り込みと名前検索に使います。漢字で始まる選択肢は、ふりがなが無いと五十音ボタンで探せません"
                            className={`w-32 shrink-0 ${themeClasses.input} text-sm`}
                            placeholder="ふりがな（任意）"
                          />
                        )}
                        <button
                          type="button"
                          onClick={() => setFollowUpTarget({ fieldIndex: index, optIndex })}
                          title="この選択肢が選ばれたときに表示する追加質問を設定"
                          className={`shrink-0 px-2 py-1 text-xs rounded border ${(opt.additional_questions || []).length > 0 ? (theme === 'light' ? 'border-[rgb(244,144,49)] text-[rgb(220,125,35)] bg-orange-50' : 'border-cyan-500 text-cyan-300 bg-cyan-950/40') : themeClasses.button.secondary}`}
                        >
                          追加質問{(opt.additional_questions || []).length > 0 ? `(${countAdditionalQuestionsDeep(opt.additional_questions)})` : ''}
                        </button>
                        <button
                          type="button"
                          onClick={() => setOptionSettingsTarget({ fieldIndex: index, optIndex })}
                          title="この選択肢の設定（送信時に追加で送るメッセージ / 予約した人に付けるタグ）"
                          className={`shrink-0 px-2 py-1 text-xs rounded border ${(opt.extra_message?.enabled === true || (opt.tags || []).length > 0) ? (theme === 'light' ? 'border-[rgb(244,144,49)] text-[rgb(220,125,35)] bg-orange-50' : 'border-cyan-500 text-cyan-300 bg-cyan-950/40') : themeClasses.button.secondary}`}
                        >
                          {optionSettingsButtonLabel(opt.extra_message, (opt.tags || []).length > 0 ? 1 : 0)}
                        </button>
                        <button
                          onClick={() => {
                            const currentFields = [...(form.config?.custom_fields || [])];
                            const newOptions = [...(currentFields[index].options || [])];
                            newOptions.splice(optIndex, 1);
                            currentFields[index] = { ...currentFields[index], options: newOptions };
                            const updatedForm = {
                              ...form,
                              config: {
                                ...form.config,
                                custom_fields: currentFields
                              }
                            };
                            onUpdate(updatedForm);
                          }}
                          className={`text-red-400 hover:text-red-300`}
                        >
                          ×
                        </button>
                      </div>
                    ))}
                    <button
                      onClick={() => {
                        const currentFields = [...(form.config?.custom_fields || [])];
                        const newOptions = [...(currentFields[index].options || [])];
                        newOptions.push({ label: '', value: '' });
                        currentFields[index] = { ...currentFields[index], options: newOptions };
                        const updatedForm = {
                          ...form,
                          config: {
                            ...form.config,
                            custom_fields: currentFields
                          }
                        };
                        onUpdate(updatedForm);
                      }}
                      className={`text-sm ${theme === 'light' ? 'text-[rgb(244,144,49)] hover:text-[rgb(220,125,35)]' : 'text-cyan-400 hover:text-cyan-300'}`}
                    >
                      + 選択肢を追加
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
          {(!form.config?.custom_fields || form.config.custom_fields.length === 0) && (
            <p className={`text-sm ${themeClasses.text.tertiary} text-center py-4`}>
              カスタムフィールドがありません。「項目を追加」ボタンで追加してください。
            </p>
          )}
        </div>
      </div>
          </div>
        )}
      </div>

      {/* カテゴリー・メニューセクション */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center space-x-2">
            <svg className={`w-4 h-4 ${themeClasses.text.secondary}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 10h16M4 14h16M4 18h16" />
            </svg>
            <span className={`text-sm font-semibold ${themeClasses.text.primary}`}>カテゴリー・メニュー</span>
            <span className={`text-xs ${themeClasses.text.tertiary}`}>{categories.length}カテゴリー</span>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={handleCopyMenuInfo}
              data-slot-name="menu-info-copy"
              title="このフォームのメニュー・オプションの名前と料金・所要時間を、文章でコピーします（LINE などにそのまま貼れます）。保存していない変更も含みます"
              className={`px-3 py-1.5 text-sm rounded-md flex items-center space-x-1 ${menuInfoCopyState === 'copied' ? themeClasses.button.primary : themeClasses.button.secondary}`}
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
              </svg>
              <span>
                {menuInfoCopyState === 'copied' ? 'コピーしました' : menuInfoCopyState === 'empty' ? 'メニューがありません' : menuInfoCopyState === 'failed' ? 'コピーできませんでした' : '現在のメニュー情報コピー'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setHeadingsOpen(v => !v)}
              title="予約フォームに表示される「メニューをお選びください」「オプション」の文言を変更"
              className={`px-3 py-1.5 text-sm rounded-md flex items-center space-x-1 ${headingsOpen ? themeClasses.button.primary : themeClasses.button.secondary}`}
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
              </svg>
              <span>見出しの文言を変更</span>
            </button>
            <button
              onClick={handleOpenAddCategory}
              className={`px-3 py-1.5 text-sm rounded-md flex items-center space-x-1 ${themeClasses.button.primary}`}
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
              </svg>
              <span>カテゴリー追加</span>
            </button>
          </div>
        </div>

        {/* 見出しの文言（予約フォームの「メニューをお選びください」「オプション」） */}
        {headingsOpen && (
          <div className={`p-4 ${themeClasses.card} rounded-lg space-y-3`}>
            <div>
              <h3 className={`text-sm font-medium ${themeClasses.text.primary}`}>✏️ 見出しの文言</h3>
              <p className={`text-xs ${themeClasses.text.secondary} mt-1`}>
                予約フォームに表示される見出しを変更できます。空のときは既定の文言になります（{MENU_HEADING_MAX} 文字まで）。
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className={`block text-xs ${themeClasses.text.secondary} mb-1`}>メニュー欄の見出し（既定: {DEFAULT_MENU_HEADING}）</label>
                <input
                  type="text"
                  value={displayOptions?.menu_heading || ''}
                  maxLength={MENU_HEADING_MAX}
                  onChange={(e) => updateDisplayOptions({ menu_heading: e.target.value })}
                  placeholder={DEFAULT_MENU_HEADING}
                  className={`w-full ${themeClasses.input} text-sm`}
                />
                <HeadingContentEditor
                  idPrefix="menu"
                  storeId={form.store_id}
                  text={displayOptions?.menu_heading_text || ''}
                  imageUrl={displayOptions?.menu_heading_image || ''}
                  order={displayOptions?.menu_heading_order === 'image_text' ? 'image_text' : 'text_image'}
                  theme={theme}
                  onChange={(patch) => updateDisplayOptions({
                    ...(patch.text !== undefined ? { menu_heading_text: patch.text } : {}),
                    ...(patch.image !== undefined ? { menu_heading_image: patch.image } : {}),
                    ...(patch.order !== undefined ? { menu_heading_order: patch.order } : {}),
                  })}
                />
              </div>
              <div>
                <label className={`block text-xs ${themeClasses.text.secondary} mb-1`}>オプション欄の見出し（既定: {DEFAULT_OPTIONS_HEADING}）</label>
                <input
                  type="text"
                  value={displayOptions?.options_heading || ''}
                  maxLength={MENU_HEADING_MAX}
                  onChange={(e) => updateDisplayOptions({ options_heading: e.target.value })}
                  placeholder={DEFAULT_OPTIONS_HEADING}
                  className={`w-full ${themeClasses.input} text-sm`}
                />
                <p className={`text-[10px] ${themeClasses.text.tertiary} mt-1`}>メニュー直下のオプションとカテゴリー共通オプションの両方に使われます</p>
                <HeadingContentEditor
                  idPrefix="options"
                  storeId={form.store_id}
                  text={displayOptions?.options_heading_text || ''}
                  imageUrl={displayOptions?.options_heading_image || ''}
                  order={displayOptions?.options_heading_order === 'image_text' ? 'image_text' : 'text_image'}
                  theme={theme}
                  onChange={(patch) => updateDisplayOptions({
                    ...(patch.text !== undefined ? { options_heading_text: patch.text } : {}),
                    ...(patch.image !== undefined ? { options_heading_image: patch.image } : {}),
                    ...(patch.order !== undefined ? { options_heading_order: patch.order } : {}),
                  })}
                />
              </div>
            </div>
            <div className={`text-xs ${themeClasses.text.secondary} rounded border p-3 ${theme === 'light' ? 'bg-gray-50 border-gray-200' : 'bg-gray-900/50 border-gray-700'}`}>
              <p className={`text-[10px] ${themeClasses.text.tertiary} mb-1`}>フォーム上の表示:</p>
              <p className={`font-medium ${themeClasses.text.primary}`}>{resolveMenuHeadings(form.config).menu_heading}</p>
              {((displayOptions?.menu_heading_text || '').trim() || displayOptions?.menu_heading_image) && (
                <p className={`ml-2 ${themeClasses.text.tertiary}`}>（見出しの下にテキスト / 画像）</p>
              )}
              <p className={`mt-1 ml-4`}>└ {resolveMenuHeadings(form.config).options_heading}</p>
              {((displayOptions?.options_heading_text || '').trim() || displayOptions?.options_heading_image) && (
                <p className={`ml-6 ${themeClasses.text.tertiary}`}>（見出しの下にテキスト / 画像）</p>
              )}
            </div>
            <div className="flex justify-end">
              <button type="button" onClick={() => setHeadingsOpen(false)} className={`px-3 py-1 text-xs rounded-md ${themeClasses.button.secondary}`}>閉じる</button>
            </div>
          </div>
        )}
      </div>

      {/* カテゴリーアコーディオン */}
      <div className="space-y-3">
        {categories.map((category, categoryIndex) => {
          const isOpen = openCategories.has(category.id);
          const isDragOver = dragOverCategoryIndex === categoryIndex && dragCategoryIndex !== null && dragCategoryIndex !== categoryIndex;
          return (
            <div
              key={category.id}
              className={`${themeClasses.card} rounded-lg overflow-hidden transition-shadow ${isDragOver ? (theme === 'light' ? 'ring-2 ring-[rgb(244,144,49)]' : 'ring-2 ring-cyan-400') : ''} ${dragCategoryIndex === categoryIndex ? 'opacity-60' : ''}`}
              onDragOver={(e) => { if (dragCategoryIndex !== null) { e.preventDefault(); setDragOverCategoryIndex(categoryIndex); } }}
              onDrop={(e) => { if (dragCategoryIndex !== null) { e.preventDefault(); handleCategoryDrop(categoryIndex); } }}
            >
              {/* カテゴリーヘッダー（掴んで上下に移動で並び替え可能） */}
              <div
                className={`flex items-center justify-between p-4 cursor-pointer ${theme === 'light' ? 'hover:bg-gray-50' : 'hover:bg-gray-700/50'}`}
                onClick={() => toggleCategory(category.id)}
                draggable
                onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; setDragCategoryIndex(categoryIndex); }}
                onDragEnd={() => { setDragCategoryIndex(null); setDragOverCategoryIndex(null); }}
                title="ドラッグでカテゴリーを並び替え"
              >
                <div className="flex items-center space-x-2 flex-1 min-w-0">
                  <span className={`text-xs ${themeClasses.text.secondary}`}>{isOpen ? '▼' : '▶'}</span>
                  <h4 className={`font-medium ${themeClasses.text.primary} truncate`}>{category.name}</h4>
                  {category.display_name && category.display_name !== category.name && (
                    <span className={`text-xs ${themeClasses.text.secondary} truncate`}>（{category.display_name}）</span>
                  )}
                  <span className={`text-xs px-1.5 py-0.5 rounded ${themeClasses.badge.cyan} flex-shrink-0`}>
                    {category.menus.length}メニュー
                  </span>
                  {(category.options || []).length > 0 && (
                    <span className={`text-xs px-1.5 py-0.5 rounded ${themeClasses.badge.cyan} flex-shrink-0`}>
                      {category.options.length}オプション
                    </span>
                  )}
                </div>
                <div className="flex space-x-1 ml-2" onClick={e => e.stopPropagation()}>
                  <button
                    onClick={() => duplicateCategory(categoryIndex)}
                    className={`p-1.5 rounded ${themeClasses.text.secondary} ${theme === 'light' ? 'hover:bg-gray-100' : 'hover:bg-gray-700'}`}
                    title="カテゴリーを複製（メニュー・オプションごと）"
                  >
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                    </svg>
                  </button>
                  <button
                    onClick={() => moveCategory(categoryIndex, 'up')}
                    disabled={categoryIndex === 0}
                    className={`p-1.5 rounded ${categoryIndex === 0 ? 'opacity-30 cursor-not-allowed' : ''} ${themeClasses.text.secondary} ${theme === 'light' ? 'hover:bg-gray-100' : 'hover:bg-gray-700'}`}
                    title="上へ移動"
                  >
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" />
                    </svg>
                  </button>
                  <button
                    onClick={() => moveCategory(categoryIndex, 'down')}
                    disabled={categoryIndex === categories.length - 1}
                    className={`p-1.5 rounded ${categoryIndex === categories.length - 1 ? 'opacity-30 cursor-not-allowed' : ''} ${themeClasses.text.secondary} ${theme === 'light' ? 'hover:bg-gray-100' : 'hover:bg-gray-700'}`}
                    title="下へ移動"
                  >
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                    </svg>
                  </button>
                  <button
                    onClick={() => handleOpenEditCategory(category)}
                    className={`p-1.5 rounded ${theme === 'light' ? 'text-[rgb(244,144,49)] hover:text-[rgb(220,125,35)] hover:bg-gray-100' : 'text-cyan-400 hover:text-cyan-300 hover:bg-gray-700'}`}
                    title="カテゴリー編集"
                  >
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                    </svg>
                  </button>
                  {categories.length > 1 && (
                    <button
                      onClick={() => handleDeleteCategory(category.id)}
                      className={`p-1.5 rounded text-red-400 hover:text-red-300 ${theme === 'light' ? 'hover:bg-gray-100' : 'hover:bg-gray-700'}`}
                      title="カテゴリー削除"
                    >
                      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                      </svg>
                    </button>
                  )}
                </div>
              </div>

              {/* カテゴリーボディ */}
              {isOpen && (
                <div className={`p-4 border-t ${themeClasses.divider} space-y-4`}>
                  {/* メニュー一覧 */}
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <h5 className={`text-sm font-medium ${themeClasses.text.primary}`}>メニュー</h5>
                      <button
                        onClick={() => handleAddMenuItem(category.id)}
                        className={`px-2 py-1 text-xs rounded-md flex items-center space-x-1 ${themeClasses.button.primary}`}
                      >
                        <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                        </svg>
                        <span>メニュー追加</span>
                      </button>
                    </div>
                    {category.menus.length === 0 ? (
                      <p className={`text-xs text-center py-3 rounded ${themeClasses.emptyState}`}>まだメニューがありません</p>
                    ) : (
                      <div className="space-y-2">
                        {category.menus.map((menu, menuIndex) => (
                          <div
                            key={menu.id}
                            className={`flex items-center justify-between p-3 rounded-md ${themeClasses.highlight} ${dragOverMenuInfo?.catId === category.id && dragOverMenuInfo?.index === menuIndex && dragMenuInfo && dragMenuInfo.index !== menuIndex ? (theme === 'light' ? 'ring-2 ring-[rgb(244,144,49)]' : 'ring-2 ring-cyan-400') : ''} ${dragMenuInfo?.catId === category.id && dragMenuInfo?.index === menuIndex ? 'opacity-60' : ''}`}
                            draggable
                            title="ドラッグでメニューを並び替え"
                            onDragStart={(e) => { e.stopPropagation(); e.dataTransfer.effectAllowed = 'move'; setDragMenuInfo({ catId: category.id, index: menuIndex }); }}
                            onDragEnd={() => { setDragMenuInfo(null); setDragOverMenuInfo(null); }}
                            onDragOver={(e) => { if (dragMenuInfo?.catId === category.id) { e.preventDefault(); e.stopPropagation(); setDragOverMenuInfo({ catId: category.id, index: menuIndex }); } }}
                            onDrop={(e) => { if (dragMenuInfo?.catId === category.id) { e.preventDefault(); e.stopPropagation(); handleMenuRowDrop(category.id, menuIndex); } }}
                          >
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center space-x-2 flex-wrap gap-1">
                                <span className={`font-medium text-sm ${themeClasses.text.primary}`}>{menu.name}</span>
                                {menu.has_submenu && <span className={`text-xs px-1 py-0.5 rounded ${themeClasses.badge.cyan}`}>サブメニュー</span>}
                                {menu.options && menu.options.length > 0 && <span className={`text-xs px-1 py-0.5 rounded ${themeClasses.badge.cyan}`}>{menu.options.length}オプション</span>}
                              </div>
                              <p className={`text-xs ${themeClasses.text.secondary} mt-0.5`}>
                                {menu.has_submenu && menu.sub_menu_items?.length
                                  ? `${menu.sub_menu_items.length}サブメニュー`
                                  : `${(menu.price || 0) > 0 ? `¥${(menu.price || 0).toLocaleString()}` : '価格未設定'} • ${menu.duration || 0}分`}
                              </p>
                            </div>
                            <div className="flex space-x-1 ml-2">
                              <button
                                onClick={() => handleMoveMenuItem(category.id, menu.id, 'up')}
                                disabled={menuIndex === 0}
                                title="上へ移動"
                                className={`p-1.5 rounded ${theme === 'light' ? 'text-gray-500 hover:text-gray-700 hover:bg-white' : 'text-gray-400 hover:text-gray-200 hover:bg-gray-700'} disabled:opacity-30 disabled:cursor-not-allowed`}
                              >
                                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" /></svg>
                              </button>
                              <button
                                onClick={() => handleMoveMenuItem(category.id, menu.id, 'down')}
                                disabled={menuIndex === category.menus.length - 1}
                                title="下へ移動"
                                className={`p-1.5 rounded ${theme === 'light' ? 'text-gray-500 hover:text-gray-700 hover:bg-white' : 'text-gray-400 hover:text-gray-200 hover:bg-gray-700'} disabled:opacity-30 disabled:cursor-not-allowed`}
                              >
                                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                              </button>
                              <button onClick={() => handleEditMenuItem(category.id, menu)} className={`p-1.5 rounded ${theme === 'light' ? 'text-[rgb(244,144,49)] hover:text-[rgb(220,125,35)] hover:bg-white' : 'text-cyan-400 hover:text-cyan-300 hover:bg-gray-700'}`}>
                                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
                              </button>
                              <button onClick={() => handleDeleteMenuItem(category.id, menu.id)} className={`p-1.5 rounded text-red-400 hover:text-red-300 ${theme === 'light' ? 'hover:bg-white' : 'hover:bg-gray-700'}`}>
                                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    <CategoryContentBlocksEditor
                      category={category}
                      target="menus"
                      storeId={form.store_id}
                      theme={theme}
                      onChange={(blocks) => updateCategoryContentBlocks(category.id, blocks)}
                    />
                  </div>

                  {/* カテゴリー共通オプション */}
                  <div className={`pt-3 border-t ${themeClasses.divider}`}>
                    <div className="flex items-center justify-between mb-3">
                      <div>
                        <h5 className={`text-sm font-medium ${themeClasses.text.primary}`}>カテゴリー共通オプション</h5>
                        <p className={`text-xs ${themeClasses.text.secondary}`}>このカテゴリー全体で選択できるオプション（眉カット、保湿パックなど）</p>
                      </div>
                      <div className="flex items-center space-x-2">
                        <button
                          type="button"
                          onClick={() => setCatHeadingOpenIds(prev => prev.includes(category.id) ? prev.filter(id => id !== category.id) : [...prev, category.id])}
                          className={`px-2 py-1 text-xs rounded-md ${(catHeadingOpenIds.includes(category.id) || (category.options_heading || '').trim()) ? themeClasses.button.primary : themeClasses.button.secondary}`}
                          data-slot="category-options-heading-button"
                        >
                          見出しを変更
                        </button>
                        <button
                          onClick={() => handleOpenCopyOpts(category.id)}
                          disabled={categories.length <= 1 || (category.options || []).length === 0}
                          title={
                            categories.length <= 1
                              ? '他にカテゴリーがありません'
                              : (category.options || []).length === 0
                                ? 'コピーするオプションがありません'
                                : '他のカテゴリーへオプションをコピー'
                          }
                          className={`px-2 py-1 text-xs rounded-md flex items-center space-x-1 ${themeClasses.button.secondary} disabled:opacity-50 disabled:cursor-not-allowed`}
                        >
                          <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                          </svg>
                          <span>別のカテゴリーにコピー</span>
                        </button>
                        <button
                          onClick={() => handleAddCatOpt(category.id)}
                          className={`px-2 py-1 text-xs rounded-md flex items-center space-x-1 ${themeClasses.button.primary}`}
                        >
                          <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                          </svg>
                          <span>オプション追加</span>
                        </button>
                      </div>
                    </div>
                    {(catHeadingOpenIds.includes(category.id) || (category.options_heading || '').trim()) && (
                      <div className={`mb-3 rounded-md p-3 ${themeClasses.card}`} data-slot="category-options-heading">
                        <label className={`block text-xs ${themeClasses.text.secondary} mb-1`}>
                          このカテゴリーの共通オプション欄の見出し（予約フォームで、オプションの一覧の上に出る文言）
                        </label>
                        <input
                          type="text"
                          value={category.options_heading || ''}
                          maxLength={MENU_HEADING_MAX}
                          onChange={(e) => updateCategoryOptionsHeading(category.id, e.target.value)}
                          placeholder="例: オプションをつけたい場合はお選びください"
                          className={`w-full px-3 py-2 rounded-md text-sm ${themeClasses.input}`}
                        />
                        <p className={`text-xs ${themeClasses.text.tertiary} mt-1`}>
                          空のときは、フォーム全体の見出し（いまは「{resolveMenuHeadings(form.config).options_heading}」）を使います。{MENU_HEADING_MAX} 文字まで。
                        </p>
                      </div>
                    )}
                    {(category.options || []).length === 0 ? (
                      <p className={`text-xs text-center py-3 rounded ${themeClasses.emptyState}`}>カテゴリー共通オプションなし</p>
                    ) : (
                      <div className="space-y-2">
                        {(category.options || []).map((opt, optIndex) => (
                          <div
                            key={opt.id}
                            className={`flex items-center justify-between p-2 rounded-md ${themeClasses.highlight} ${dragOverCatOptInfo?.catId === category.id && dragOverCatOptInfo?.index === optIndex && dragCatOptInfo && dragCatOptInfo.index !== optIndex ? (theme === 'light' ? 'ring-2 ring-[rgb(244,144,49)]' : 'ring-2 ring-cyan-400') : ''} ${dragCatOptInfo?.catId === category.id && dragCatOptInfo?.index === optIndex ? 'opacity-60' : ''}`}
                            draggable
                            title="ドラッグでオプションを並び替え"
                            onDragStart={(e) => { e.stopPropagation(); e.dataTransfer.effectAllowed = 'move'; setDragCatOptInfo({ catId: category.id, index: optIndex }); }}
                            onDragEnd={() => { setDragCatOptInfo(null); setDragOverCatOptInfo(null); }}
                            onDragOver={(e) => { if (dragCatOptInfo?.catId === category.id) { e.preventDefault(); e.stopPropagation(); setDragOverCatOptInfo({ catId: category.id, index: optIndex }); } }}
                            onDrop={(e) => { if (dragCatOptInfo?.catId === category.id) { e.preventDefault(); e.stopPropagation(); handleCatOptRowDrop(category.id, optIndex); } }}
                          >
                            <div>
                              <span className={`text-sm ${themeClasses.text.primary}`}>{opt.name}</span>
                              <p className={`text-xs ${themeClasses.text.secondary}`}>
                                {(opt.price || 0) > 0 ? `¥${(opt.price || 0).toLocaleString()}` : '無料'} • {(opt.duration || 0) > 0 ? `${opt.duration}分` : '-'}
                              </p>
                            </div>
                            <div className="flex space-x-1">
                              <button
                                onClick={() => handleMoveCatOpt(category.id, opt.id, 'up')}
                                disabled={optIndex === 0}
                                title="上へ移動"
                                className={`p-1.5 rounded ${theme === 'light' ? 'text-gray-500 hover:text-gray-700 hover:bg-white' : 'text-gray-400 hover:text-gray-200 hover:bg-gray-700'} disabled:opacity-30 disabled:cursor-not-allowed`}
                              >
                                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" /></svg>
                              </button>
                              <button
                                onClick={() => handleMoveCatOpt(category.id, opt.id, 'down')}
                                disabled={optIndex === (category.options || []).length - 1}
                                title="下へ移動"
                                className={`p-1.5 rounded ${theme === 'light' ? 'text-gray-500 hover:text-gray-700 hover:bg-white' : 'text-gray-400 hover:text-gray-200 hover:bg-gray-700'} disabled:opacity-30 disabled:cursor-not-allowed`}
                              >
                                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                              </button>
                              <button onClick={() => handleEditCatOpt(category.id, opt)} className={`p-1.5 rounded ${theme === 'light' ? 'text-[rgb(244,144,49)] hover:text-[rgb(220,125,35)] hover:bg-white' : 'text-cyan-400 hover:text-cyan-300 hover:bg-gray-700'}`}>
                                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
                              </button>
                              <button onClick={() => handleDeleteCatOpt(category.id, opt.id)} className={`p-1.5 rounded text-red-400 hover:text-red-300 ${theme === 'light' ? 'hover:bg-white' : 'hover:bg-gray-700'}`}>
                                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    <CategoryContentBlocksEditor
                      category={category}
                      target="options"
                      storeId={form.store_id}
                      theme={theme}
                      onChange={(blocks) => updateCategoryContentBlocks(category.id, blocks)}
                    />
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* カテゴリー名入力モーダル */}
      {categoryModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className={`w-full max-w-md mx-4 p-6 rounded-lg shadow-xl ${theme === 'light' ? 'bg-white' : 'bg-gray-800'}`}>
            <h3 className={`text-lg font-semibold mb-4 ${themeClasses.text.primary}`}>
              {editingCategory ? 'カテゴリーを編集' : 'カテゴリーを追加'}
            </h3>
            <div className="space-y-3 mb-6">
              <div>
                <label className={`block text-sm ${themeClasses.label} mb-1`}>カテゴリー名 <span className="text-red-400">*</span></label>
                <input
                  type="text"
                  value={catName}
                  onChange={e => setCatName(e.target.value)}
                  placeholder="例：ブライダルコース"
                  className={themeClasses.input}
                  autoFocus
                />
              </div>
              <div>
                <label className={`block text-sm ${themeClasses.label} mb-1`}>表示名（省略時はカテゴリー名と同じ）</label>
                <input
                  type="text"
                  value={catDisplayName}
                  onChange={e => setCatDisplayName(e.target.value)}
                  placeholder="例：◆ブライダルコース◆"
                  className={themeClasses.input}
                />
              </div>
              <div>
                <label className={`block text-sm ${themeClasses.label} mb-1`}>カテゴリー画像（任意）</label>
                {catImage ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={catImage} alt="カテゴリー画像プレビュー" className="max-h-32 rounded-md border mb-2" />
                ) : (
                  <p className={`text-xs ${themeClasses.text.tertiary} mb-2`}>画像が未設定です</p>
                )}
                <div className="flex items-center gap-2">
                  <label className={`px-3 py-1.5 text-sm rounded-md cursor-pointer ${themeClasses.button.secondary}`}>
                    {catImageUploading ? 'アップロード中...' : '画像を選択'}
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      disabled={catImageUploading}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) handleCategoryImageUpload(file);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  {catImage && (
                    <button
                      type="button"
                      onClick={() => setCatImage('')}
                      className="px-3 py-1.5 text-sm rounded-md text-red-400 hover:text-red-300"
                    >
                      画像を削除
                    </button>
                  )}
                </div>
                <p className={`text-xs ${themeClasses.text.tertiary} mt-1`}>
                  予約フォームのカテゴリー見出しの下に表示されます
                </p>
              </div>
            </div>
            <div className="flex space-x-3 justify-end">
              <button onClick={() => { setCategoryModalOpen(false); setEditingCategory(null); }} className={`px-4 py-2 rounded-md text-sm ${themeClasses.button.secondary}`}>
                キャンセル
              </button>
              <button onClick={handleSaveCategory} disabled={!catName.trim()} className={`px-4 py-2 rounded-md text-sm ${themeClasses.button.primary} disabled:opacity-50`}>
                {editingCategory ? '更新' : '追加'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* メニューアイテムモーダル */}
      <MenuItemModal
        key={`menu-${activeMenuCategoryId}-${selectedMenuItem?.id || 'new'}`}
        isOpen={menuModalOpen}
        onClose={() => setMenuModalOpen(false)}
        onSave={handleSaveMenuItem}
        onCopyOptions={handleCopyMenuOptions}
        menuItem={selectedMenuItem}
        categoryId={activeMenuCategoryId}
        genderEnabled={form.config?.gender_selection?.enabled || false}
        theme={theme}
        form={form}
      />

      {/* カテゴリー共通オプションモーダル（MenuItemModalを流用） */}
      <MenuItemModal
        key={`catopt-${activeCatOptCategoryId}-${editingCatOpt?.id || 'new'}`}
        isOpen={catOptModalOpen}
        onClose={() => setCatOptModalOpen(false)}
        onSave={handleSaveCatOpt}
        menuItem={editingCatOpt}
        categoryId={activeCatOptCategoryId}
        genderEnabled={false}
        theme={theme}
        form={form}
        asCategoryOption
      />

      {/* カスタムフィールドの選択肢ごとの追加質問 */}
      {followUpTarget && followUpField && followUpOption && (
        <div className={`fixed inset-0 flex items-center justify-center z-50 ${themeClasses.modalOverlay}`}>
          <div className={`rounded-lg shadow-xl max-w-2xl w-full mx-4 max-h-[90vh] overflow-y-auto ${themeClasses.modal}`}>
            <div className="p-6">
              <div className="flex items-start justify-between mb-4 gap-3">
                <div className="min-w-0">
                  <h3 className={`text-lg font-semibold ${themeClasses.text.primary}`}>選択肢の追加質問</h3>
                  <p className={`text-xs ${themeClasses.text.tertiary} mt-1 break-words`}>
                    「{followUpField.title || '項目'}」で「{followUpOption.label || `選択肢 ${followUpTarget.optIndex + 1}`}」が選ばれたときだけ、ここで設定した質問がその項目の直下に表示されます。
                  </p>
                </div>
                <button type="button" onClick={() => setFollowUpTarget(null)} className={`${themeClasses.text.secondary} text-xl leading-none shrink-0`} aria-label="閉じる">×</button>
              </div>
              <AdditionalQuestionsEditor
                questions={followUpOption.additional_questions || []}
                onChange={updateFollowUpQuestions}
                theme={theme}
              />
              <div className={`flex justify-end mt-6 pt-4 border-t ${themeClasses.divider}`}>
                <button type="button" onClick={() => setFollowUpTarget(null)} className={`px-4 py-2 rounded-md ${themeClasses.button.primary}`}>閉じる</button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* カスタムフィールドの選択肢ごとの設定（送信時の追加メッセージ / タグ） */}
      {optionSettingsTarget && optionSettingsField && optionSettingsOption && (
        <div className={`fixed inset-0 flex items-center justify-center z-50 ${themeClasses.modalOverlay}`}>
          <div className={`rounded-lg shadow-xl max-w-2xl w-full mx-4 max-h-[90vh] overflow-y-auto ${themeClasses.modal}`}>
            <div className="p-6 space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className={`text-lg font-semibold ${themeClasses.text.primary}`}>選択肢の設定</h3>
                  <p className={`text-xs ${themeClasses.text.tertiary} mt-1 break-words`}>
                    「{optionSettingsField.title || '項目'}」の「{optionSettingsOption.label || `選択肢 ${optionSettingsTarget.optIndex + 1}`}」が選ばれた状態で予約が送信されたときの動作です。
                  </p>
                </div>
                <button type="button" onClick={() => setOptionSettingsTarget(null)} className={`${themeClasses.text.secondary} text-xl leading-none shrink-0`} aria-label="閉じる">×</button>
              </div>
              <OptionExtraMessageEditor
                targetLabel={optionSettingsOption.label || `選択肢 ${optionSettingsTarget.optIndex + 1}`}
                value={optionSettingsOption.extra_message}
                onChange={(extra_message) => updateOptionSettings({ extra_message })}
                idPrefix={`cf-xm-${optionSettingsField.id}-${optionSettingsTarget.optIndex}`}
                theme={theme}
              />
              <div className={`rounded-md border p-3 space-y-2 ${theme === 'light' ? 'border-gray-200 bg-gray-50' : 'border-gray-700 bg-gray-900/40'}`}>
                <p className={`text-sm font-medium ${themeClasses.text.primary}`}>タグ</p>
                <p className={`text-xs ${themeClasses.text.tertiary}`}>
                  この選択肢を選んで予約した人（予約に紐付いた顧客）に、顧客管理で使えるタグを自動で付けます（配信の絞り込みなどに使えます）
                </p>
                <TagInput
                  id={`cf-tags-${optionSettingsField.id}-${optionSettingsTarget.optIndex}`}
                  value={optionSettingsOption.tags || []}
                  onChange={(tags) => updateOptionSettings({ tags: tags.length > 0 ? tags : undefined })}
                  storeId={form.store_id}
                />
              </div>
              <div className={`flex justify-end pt-4 border-t ${themeClasses.divider}`}>
                <button type="button" onClick={() => setOptionSettingsTarget(null)} className={`px-4 py-2 rounded-md ${themeClasses.button.primary}`}>閉じる</button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* カテゴリー共通オプションを別カテゴリーへコピーするモーダル */}

      {copyOptsModalOpen && (() => {
        const sourceCat = categories.find(c => c.id === copyOptsSourceCategoryId);
        const sourceOptions = sourceCat?.options || [];
        const otherCategories = categories.filter(c => c.id !== copyOptsSourceCategoryId);
        return (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
            <div className={`w-full max-w-md mx-4 p-6 rounded-lg shadow-xl ${theme === 'light' ? 'bg-white' : 'bg-gray-800'}`}>
              <h3 className={`text-lg font-semibold mb-1 ${themeClasses.text.primary}`}>
                カテゴリー共通オプションをコピー
              </h3>
              <p className={`text-xs mb-4 ${themeClasses.text.secondary}`}>
                コピー元: <span className={themeClasses.text.primary}>{sourceCat?.name || '-'}</span>
                （{sourceOptions.length}件のオプション）
              </p>
              <p className={`text-sm mb-2 ${themeClasses.label}`}>
                コピー先カテゴリーを選択（複数選択可）:
              </p>
              <div className="space-y-2 max-h-64 overflow-y-auto mb-6 pr-1">
                {otherCategories.length === 0 ? (
                  <p className={`text-xs text-center py-3 rounded ${themeClasses.emptyState}`}>
                    他にカテゴリーがありません
                  </p>
                ) : (
                  otherCategories.map(c => {
                    const checked = copyOptsTargetIds.has(c.id);
                    const existing = (c.options || []).length;
                    return (
                      <label
                        key={c.id}
                        className={`flex items-center justify-between p-2 rounded-md cursor-pointer ${themeClasses.highlight}`}
                      >
                        <span className="flex items-center space-x-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => handleToggleCopyOptsTarget(c.id)}
                            className="w-4 h-4"
                          />
                          <span className={`text-sm ${themeClasses.text.primary}`}>{c.name}</span>
                        </span>
                        <span className={`text-xs ${themeClasses.text.secondary}`}>
                          現在 {existing}件
                          {existing > 0 && checked ? ` → +${sourceOptions.length}件追加` : ''}
                        </span>
                      </label>
                    );
                  })
                )}
              </div>
              <p className={`text-xs mb-4 ${themeClasses.text.secondary}`}>
                ※ 既存のオプションには追加（追記）されます。同名のオプションがあっても重複したまま並びます（後で個別に削除できます）。
              </p>
              <div className="flex space-x-3 justify-end">
                <button
                  onClick={() => setCopyOptsModalOpen(false)}
                  className={`px-4 py-2 rounded-md text-sm ${themeClasses.button.secondary}`}
                >
                  キャンセル
                </button>
                <button
                  onClick={handlePerformCopyOpts}
                  disabled={copyOptsTargetIds.size === 0}
                  className={`px-4 py-2 rounded-md text-sm ${themeClasses.button.primary} disabled:opacity-50 disabled:cursor-not-allowed`}
                >
                  {copyOptsTargetIds.size > 0
                    ? `${copyOptsTargetIds.size}カテゴリーにコピー`
                    : 'コピー'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};

export default MenuStructureEditor;
