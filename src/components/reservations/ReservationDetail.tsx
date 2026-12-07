'use client';

/**
 * 予約の詳細（内容の確認・「予約内容を編集」・確認済みにする・キャンセル）
 *
 * - 予約管理タブの右の欄と、予約詳細のダイアログ（ダッシュボード・カレンダー・顧客詳細から開く）で同じものを使う
 * - 表示するだけで、予約の一覧の状態は持たない。変わった内容は onChanged で親に知らせる
 */
import { useState } from 'react';
import { CalendarClock, Edit, Phone, UserRound } from 'lucide-react';
import ReservationInfoRows from '@/components/ReservationInfoRows';
import ReservationEditForm from '@/components/ReservationEditForm';
import CustomerTicketsSection from '@/components/tickets/CustomerTicketsSection';
import { ReservationStatusChip } from '@/components/dashboard/StoreDashboard';
import { ExternalBadge, ManualEntryBadge } from '@/components/reservations/ReservationBadges';
import { fetchWithAuth } from '@/lib/client-auth';
import { formatStayRangeShort, isStayReservation } from '@/lib/stay-display';
import { reservationDateOf, reservationDayLabel, reservationDurationMinutes } from '@/lib/reservation-list';
import { jstToday } from '@/lib/reservation-calendar';
import type { AdminReservationInput } from '@/lib/reservation-detail-items';
import type { FormConfig } from '@/types/form';


const SOURCE_MEDIUM_LABELS: Record<string, string> = {
  line: 'LINE',
  instagram: 'Instagram',
  facebook: 'Facebook',
  x_twitter: 'X（旧Twitter）',
  google_maps: 'Googleマップ',
  google_search: 'Google検索',
  yahoo_search: 'Yahoo!検索',
  direct: '直接アクセス',
};

export interface ReservationDetailProps {
  storeId: string;
  reservation: any;
  /** その予約のフォームの設定（無ければ undefined） */
  formConfig: FormConfig | undefined;
  /** その予約のフォームの名前 */
  formName: string;
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  /** 予約の内容が変わったとき（変わった項目だけを渡す） */
  onChanged: (patch: Record<string, unknown>) => void;
  /** 顧客詳細を開く（顧客にひも付いていて、顧客管理を出している店舗だけ渡す） */
  onOpenCustomer?: (customerId: string) => void;
  /** 回数券の欄を出すか（回数券を表示している店舗だけ。顧客にひも付いた予約で、券を持っているお客様のときだけ出る） */
  showTickets?: boolean;
}

function whenText(reservation: any): { main: string; sub: string } {
  if (isStayReservation(reservation)) {
    return { main: formatStayRangeShort(reservation), sub: `チェックイン ${String(reservation.reservation_time || '').slice(0, 5)}` };
  }
  const date = reservationDateOf(reservation);
  const time = String(reservation.reservation_time || '').slice(0, 5);
  if (!date) return { main: time || '日時未定', sub: '' };
  const day = reservationDayLabel(date, jstToday());
  const duration = reservationDurationMinutes(reservation);
  return {
    main: `${day.label}${day.sub ? ` ${day.sub}` : ''}${time ? `　${time}` : ''}`,
    sub: duration ? `${duration} 分` : '',
  };
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}

function ItemList({ title, items, fallback, nameKeys }: { title: string; items: unknown; fallback: string; nameKeys: string[] }) {
  if (!Array.isArray(items) || items.length === 0) return null;
  return (
    <section>
      <h4 className="mb-1.5 text-[13px] font-semibold">{title}</h4>
      <ul className="space-y-1.5">
        {(items as any[]).map((item: any, index: number) => {
          const name = nameKeys.map((k) => item?.[k]).find((v) => typeof v === 'string' && v) || fallback;
          const meta = [
            item?.submenu_name ? `サブメニュー: ${item.submenu_name}` : '',
            item?.price ? `¥${Number(item.price).toLocaleString()}` : '',
            item?.duration ? `${item.duration}分` : '',
          ].filter(Boolean);
          return (
            <li key={index} className="rounded-xl bg-background px-3 py-2">
              <div className="text-sm font-medium">{name}</div>
              {meta.length > 0 && <div className="text-xs text-muted-foreground">{meta.join('・')}</div>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export default function ReservationDetail({ storeId, reservation, formConfig, formName, editing, onEditingChange, onChanged, onOpenCustomer, showTickets = false }: ReservationDetailProps) {
  const [busy, setBusy] = useState(false);
  const isExternal = reservation?.is_external === true;
  const cancelled = reservation.status === 'cancelled';

  if (editing && !isExternal) {
    return (
      <div className="space-y-3" data-slot="reservation-detail-edit">
        <p className="text-sm font-semibold">{reservation.customer_name} 様の予約内容を編集</p>
        <ReservationEditForm
        key={reservation.id}
        reservation={reservation}
        formConfig={formConfig}
        onCancel={() => onEditingChange(false)}
        onSaved={(updated) => {
          onChanged(updated);
          onEditingChange(false);
        }}
      />
      </div>
    );
  }

  const patchStatus = async (status: 'confirmed' | 'cancelled', failText: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const url =
        status === 'cancelled' && isExternal
          ? `/api/stores/${storeId}/external-reservations/${reservation.external_id}`
          : `/api/reservations/${reservation.id}`;
      const res = await fetchWithAuth(url, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ status }),
      });
      if (res.ok) onChanged({ status });
      else alert(failText);
    } catch {
      alert(failText);
    } finally {
      setBusy(false);
    }
  };

  const when = whenText(reservation);
  const phone = typeof reservation.customer_phone === 'string' ? reservation.customer_phone.trim() : '';
  const canCall = /\d{6,}/.test(phone.replace(/[^\d]/g, ''));
  const customerId = typeof reservation.customer_id === 'string' ? reservation.customer_id : '';

  return (
    <div className="space-y-4" data-slot="reservation-detail">
      <div>
        <ReservationStatusChip status={reservation.status} />
        <h3 className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xl font-bold leading-snug">
          {reservation.customer_name} 様
          <ExternalBadge reservation={reservation} />
          <ManualEntryBadge reservation={reservation} />
        </h3>
      </div>

      <div className="flex items-start gap-3 rounded-2xl bg-background px-4 py-3">
        <CalendarClock className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
        <div className="min-w-0">
          <p className="text-[13px] text-muted-foreground">{isStayReservation(reservation) ? 'ご宿泊' : '予約日時'}</p>
          <p className="text-[17px] font-bold tabular-nums leading-snug">{when.main}</p>
          {when.sub && <p className="text-[13px] text-muted-foreground">{when.sub}</p>}
        </div>
      </div>

      <dl className="grid grid-cols-[7.5em_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
        <Row label="電話番号">{phone || '—'}</Row>
        {reservation.customer_email && <Row label="メールアドレス">{reservation.customer_email}</Row>}
        {isExternal ? (
          <Row label="予約媒体">
            <ExternalBadge reservation={reservation} />
            {reservation.reservation_number && <span className="ml-2 text-xs text-muted-foreground">予約番号: {reservation.reservation_number}</span>}
          </Row>
        ) : (
          <Row label="フォーム">
            {formName}
            <span className="block break-all font-mono text-xs text-muted-foreground">{reservation.form_id}</span>
          </Row>
        )}
        {reservation.source_medium && <Row label="流入経路">{SOURCE_MEDIUM_LABELS[reservation.source_medium] || reservation.source_medium}</Row>}
      </dl>

      {/* 予約内容（担当スタッフ・性別・ご来店回数・クーポン・カスタム項目・合計・第二 / 第三希望日・メッセージ） */}
      <ReservationInfoRows formConfig={formConfig} reservation={reservation as unknown as AdminReservationInput} />

      <ItemList title="選択メニュー" items={reservation.selected_menus} fallback="メニュー" nameKeys={['menu_name', 'name']} />
      <ItemList title="選択オプション" items={reservation.selected_options} fallback="オプション" nameKeys={['option_name', 'name']} />

      {showTickets && customerId && !isExternal && <CustomerTicketsSection key={`${reservation.id}:${customerId}`} storeId={storeId} customerId={customerId} reservationId={String(reservation.id)} compact />}

      <p className="text-xs text-muted-foreground">
        作成日時: {new Date(reservation.created_at).toLocaleString('ja-JP')}
        <span className="ml-2 break-all">予約ID: {reservation.id}</span>
      </p>

      <div className="flex flex-wrap gap-2 border-t pt-3">
        {!cancelled && !isExternal && (
          <button
            type="button"
            onClick={() => onEditingChange(true)}
            className="dash-press inline-flex min-h-9 items-center gap-1.5 rounded-full bg-foreground px-4 text-[13px] font-semibold text-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            <Edit className="h-4 w-4" aria-hidden="true" />
            予約内容を編集
          </button>
        )}
        {!cancelled && !isExternal && reservation.status !== 'confirmed' && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (!confirm('この予約を確認済みにしますか？')) return;
              void patchStatus('confirmed', 'ステータスの更新に失敗しました');
            }}
            className="dash-press inline-flex min-h-9 items-center rounded-full bg-emerald-50 px-4 text-[13px] font-semibold text-emerald-800 ring-1 ring-inset ring-emerald-200 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            確認済みにする
          </button>
        )}
        {customerId && onOpenCustomer && (
          <button
            type="button"
            onClick={() => onOpenCustomer(customerId)}
            className="dash-press inline-flex min-h-9 items-center gap-1.5 rounded-full bg-card px-4 text-[13px] font-semibold ring-1 ring-inset ring-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <UserRound className="h-4 w-4" aria-hidden="true" />
            顧客を開く
          </button>
        )}
        {canCall && (
          <a
            href={`tel:${phone.replace(/[^\d+]/g, '')}`}
            className="dash-press inline-flex min-h-9 items-center gap-1.5 rounded-full bg-card px-4 text-[13px] font-semibold ring-1 ring-inset ring-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Phone className="h-4 w-4" aria-hidden="true" />
            電話する
          </a>
        )}
        {!cancelled && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              const message = isExternal
                ? 'この予約をキャンセルしますか？（Googleカレンダーのイベントも削除されます。媒体側の予約は別途キャンセルしてください）'
                : 'この予約をキャンセルしますか？';
              if (!confirm(message)) return;
              void patchStatus('cancelled', 'キャンセルに失敗しました');
            }}
            className="dash-press inline-flex min-h-9 items-center rounded-full bg-card px-4 text-[13px] font-semibold text-red-600 ring-1 ring-inset ring-red-200 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            キャンセルする
          </button>
        )}
      </div>
    </div>
  );
}
