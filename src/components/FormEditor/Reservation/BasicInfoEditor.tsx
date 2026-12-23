'use client';

import React from 'react';
import { Form } from '@/types/form';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

import { getReservationFormName } from '@/lib/form-display-name';
import FormCalendarSettings from './FormCalendarSettings';
import FormDesignPicker from './FormDesignPicker';
import { getFormDesign, resolveFormDesign } from '@/lib/form-designs';
interface BasicInfoEditorProps {
  form: Form;
  onUpdate: (form: Form) => void;
  theme?: 'light' | 'dark';
  userRole?: 'service_admin' | 'store_admin';
}

 

const BasicInfoEditor: React.FC<BasicInfoEditorProps> = ({ 
  form, 
  onUpdate, 
  theme = 'light',
  userRole = 'service_admin'
}) => {
  return (
    <div className="space-y-6">
      <div className="flex items-center space-x-2 mb-6">
        <h2 className="text-xl font-semibold">基本情報</h2>
      </div>

      <div className="space-y-2">
        <Label htmlFor="form_name">
          フォーム名 <span className="text-destructive">*</span>
        </Label>
        <Input
          id="form_name"
          type="text"
          value={getReservationFormName(form, '')}
          onChange={(e) => {
            // 正本は config.basic_info.form_name。旧フラット形式の最上位 form_name が残っている場合は
            // 表示がずれないように同じ値にそろえる
            const next = {
              ...form,
              config: {
                ...form.config,
                basic_info: {
                  ...form.config?.basic_info,
                  form_name: e.target.value
                }
              }
            };
            if ((form as any).form_name !== undefined) {
              (next as any).form_name = e.target.value;
            }
            onUpdate(next);
          }}
          placeholder="例：ヘアサロン予約フォーム"
          required
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="store_name">
          店舗名 <span className="text-destructive">*</span>
        </Label>
        <Input
          id="store_name"
          type="text"
          value={(form as any).store_name || form.config?.basic_info?.store_name || ''}
          onChange={(e) => {
            if ((form as any).store_name !== undefined) {
              // 新形式
              onUpdate({
                ...form,
                store_name: e.target.value
              } as any);
            } else {
              // 旧形式
              onUpdate({
                ...form,
                config: {
                  ...form.config,
                  basic_info: {
                    ...form.config?.basic_info,
                    store_name: e.target.value
                  }
                }
              });
            }
          }}
          placeholder="例：サロン ド ビューティー"
          required
        />
      </div>

      {/* システム管理者のみ表示、かつLINEフォームのみ */}
      {userRole === 'service_admin' && (form.config?.form_type ?? 'line') === 'line' && (
        <>
          <div className="space-y-2">
            <Label htmlFor="liff_id">LINE LIFF ID</Label>
            <Input
              id="liff_id"
              type="text"
              value={(form as any).liff_id || form.config?.basic_info?.liff_id || ''}
              onChange={(e) => {
                if ((form as any).liff_id !== undefined) {
                  // 新形式
                  onUpdate({
                    ...form,
                    liff_id: e.target.value
                  } as any);
                } else {
                  // 旧形式
                  onUpdate({
                    ...form,
                    config: {
                      ...form.config,
                      basic_info: {
                        ...form.config?.basic_info,
                        liff_id: e.target.value
                      }
                    }
                  });
                }
              }}
              placeholder="例：1234567890-abcdefgh"
            />
            <p className="text-xs text-muted-foreground">LINE Developersで作成したLIFF ID</p>
          </div>

        </>
      )}

      {/* このフォームと連携するマイカレンダー（運営のみ。LINE / Web どちらのフォームでも使える） */}
      {userRole === 'service_admin' && (
        <FormCalendarSettings form={form} onUpdate={onUpdate} theme={theme} />
      )}

      {/* フォームのデザイン（テーマカラーの上） */}
      <FormDesignPicker form={form} onUpdate={onUpdate} />

      <div className="space-y-2">
        <Label htmlFor="theme_color">テーマカラー</Label>
        {/* 色が決まっているデザインで「テーマカラーを使う」が OFF のときは、ここを変えても見た目は変わらない */}
        {(() => {
          const design = resolveFormDesign(form.config);
          const def = getFormDesign(design.id);
          if (!def.ownColors || design.use_theme_color === true) return null;
          return (
            <p className="text-xs text-amber-700 dark:text-amber-400" data-slot="theme-color-unused">
              いまのデザイン（{def.name}）は、デザインの色で表示します。テーマカラーは使われません。使うときは、上の「テーマカラーを使う」にチェックを入れてください。
            </p>
          );
        })()}
        <div className="flex items-center space-x-3">
          <Input
            id="theme_color"
            type="color"
            value={form.config?.basic_info?.theme_color || '#3B82F6'}
            onChange={(e) => {
              onUpdate({
                ...form,
                config: {
                  ...form.config,
                  basic_info: {
                    ...form.config?.basic_info,
                    theme_color: e.target.value
                  }
                }
              });
            }}
            className="w-20 h-10 rounded-md cursor-pointer border"
          />
          <span className="text-sm text-muted-foreground">フォームのメインカラー</span>
        </div>
      </div>

      {/* 公式 LINE 以外からのアクセス制限（LINE フォームのみ） */}
      {form.config?.form_type !== 'web' && (
        <div className="space-y-2 pt-2 border-t">
          <div className="flex items-center justify-between gap-4">
            <div>
              <Label htmlFor="line_only_enabled">公式LINE以外からの予約を制限する</Label>
              <p className="text-xs text-muted-foreground mt-0.5">
                ON にすると、Chrome や Safari など LINE アプリ以外のブラウザで開いたときに「公式LINEから開いてください」の案内を表示し、予約を受け付けません。管理画面のプレビューと店舗側手動予約フォームは対象外です。
              </p>
            </div>
            <button
              id="line_only_enabled"
              type="button"
              role="switch"
              aria-checked={form.config?.basic_info?.line_only !== false}
              onClick={() => {
                const enabled = !(form.config?.basic_info?.line_only !== false);
                onUpdate({
                  ...form,
                  config: {
                    ...form.config,
                    basic_info: {
                      ...form.config?.basic_info,
                      line_only: enabled,
                    },
                  },
                });
              }}
              className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors shrink-0 ${
                form.config?.basic_info?.line_only !== false
                  ? 'bg-green-500'
                  : theme === 'light' ? 'bg-gray-300' : 'bg-gray-600'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                  form.config?.basic_info?.line_only !== false ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>
        </div>
      )}

      {/* LIFF 2 通目メッセージ */}
      <div className="space-y-2 pt-2 border-t">
        <div className="flex items-center justify-between">
          <div>
            <Label htmlFor="second_message_enabled">送信時に 2 通目のメッセージを送る</Label>
            <p className="text-xs text-muted-foreground mt-0.5">
              ON にすると、フォーム送信時にこの短いテキストが LINE トークに追加で送信されます。
            </p>
          </div>
          <button
            id="second_message_enabled"
            type="button"
            role="switch"
            aria-checked={form.config?.basic_info?.second_message?.enabled === true}
            onClick={() => {
              const current = form.config?.basic_info?.second_message;
              const enabled = !(current?.enabled === true);
              onUpdate({
                ...form,
                config: {
                  ...form.config,
                  basic_info: {
                    ...form.config?.basic_info,
                    second_message: {
                      enabled,
                      text: typeof current?.text === 'string' ? current.text : '',
                    },
                  },
                },
              });
            }}
            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors shrink-0 ${
              form.config?.basic_info?.second_message?.enabled === true
                ? 'bg-green-500'
                : theme === 'light' ? 'bg-gray-300' : 'bg-gray-600'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                form.config?.basic_info?.second_message?.enabled === true ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>
        <Input
          id="second_message_text"
          type="text"
          value={form.config?.basic_info?.second_message?.text || ''}
          disabled={!(form.config?.basic_info?.second_message?.enabled === true)}
          onChange={(e) => {
            const current = form.config?.basic_info?.second_message;
            onUpdate({
              ...form,
              config: {
                ...form.config,
                basic_info: {
                  ...form.config?.basic_info,
                  second_message: {
                    enabled: current?.enabled === true,
                    text: e.target.value,
                  },
                },
              },
            });
          }}
          placeholder="例: 予約送信"
        />
      </div>

      {/* 送信ボタンの文言 / 送信完了メッセージ */}
      <div className="space-y-4 pt-2 border-t">
        <div className="space-y-2">
          <Label htmlFor="submit_button_label">「予約する」ボタンの文言</Label>
          <p className="text-xs text-muted-foreground">
            フォーム最下部の送信ボタンに表示する文字です。空欄のときは「予約する」になります（店舗側手動予約フォームは「予約を行う」のまま）。
          </p>
          <Input
            id="submit_button_label"
            type="text"
            value={form.config?.basic_info?.submit_button_label || ''}
            maxLength={30}
            onChange={(e) => onUpdate({
              ...form,
              config: { ...form.config, basic_info: { ...form.config?.basic_info, submit_button_label: e.target.value } },
            })}
            placeholder="予約する"
          />
        </div>
        {(() => {
          const basicInfo = form.config?.basic_info;
          const messageOn = basicInfo?.complete_message_enabled !== false;
          const closeOn = basicInfo?.close_after_submit !== false;
          const updateBasicInfo = (patch: Partial<Form['config']['basic_info']>) => onUpdate({
            ...form,
            config: { ...form.config, basic_info: { ...form.config?.basic_info, ...patch } },
          });
          return (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <Label htmlFor="complete_message_enabled">送信完了時に表示するメッセージ</Label>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    ボタンを押して LINE にメッセージを送信したあと、画面を閉じる前に表示する案内です。OFF にすると表示しません。
                  </p>
                </div>
                <button
                  id="complete_message_enabled"
                  type="button"
                  role="switch"
                  aria-checked={messageOn}
                  onClick={() => updateBasicInfo({ complete_message_enabled: !messageOn })}
                  className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors shrink-0 ${
                    messageOn ? 'bg-green-500' : theme === 'light' ? 'bg-gray-300' : 'bg-gray-600'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                      messageOn ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
              {messageOn ? (
                <>
                  <p className="text-xs text-muted-foreground">
                    空欄のときは「当日キャンセルは無いようにお願いいたします。」になります。
                  </p>
                  <Textarea
                    id="complete_message"
                    value={basicInfo?.complete_message || ''}
                    maxLength={300}
                    rows={2}
                    onChange={(e) => updateBasicInfo({ complete_message: e.target.value })}
                    placeholder="当日キャンセルは無いようにお願いいたします。"
                  />
                </>
              ) : (
                <div className="space-y-1.5" data-slot="complete-close-setting">
                  <p className="text-sm">メッセージを表示しないとき、送信したあとのフォーム</p>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name="close_after_submit"
                      checked={closeOn}
                      onChange={() => updateBasicInfo({ close_after_submit: true })}
                    />
                    すぐ閉じる（LINE のトークに戻る）
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name="close_after_submit"
                      checked={!closeOn}
                      onChange={() => updateBasicInfo({ close_after_submit: false })}
                    />
                    閉じない（完了の画面を出したままにする）
                  </label>
                </div>
              )}
            </div>
          );
        })()}
      </div>

      {/* システム管理者のみ表示 */}
      {userRole === 'service_admin' && (
        <div className="space-y-2">
          <Label htmlFor="status">公開ステータス</Label>
          <Select
            value={form.status}
            onValueChange={(value) => onUpdate({
              ...form,
              status: value as 'active' | 'inactive'
            })}
          >
            <SelectTrigger id="status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="inactive">非公開（下書き）</SelectItem>
              <SelectItem value="active">公開中</SelectItem>
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            {form.status === 'active' ? '顧客がフォームにアクセス可能です' : 'フォームは非公開です（管理者のみ確認可能）'}
          </p>
        </div>
      )}
    </div>
  );
};

export default BasicInfoEditor;
