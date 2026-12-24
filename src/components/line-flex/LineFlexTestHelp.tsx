'use client';

/**
 * 「テスト送信」の説明（だれに・何が送られるか）。テスト送信のボタンの横の「テスト送信とは？」で開く
 */
interface Props {
  /** まだ 1 回も保存していない */
  unsaved: boolean;
  /** 保存していない変更がある */
  dirty: boolean;
  /** いまの「送る内容の並び」の通数 */
  count: number;
  onClose: () => void;
}

export default function LineFlexTestHelp({ unsaved, dirty, count, onClose }: Props) {
  return (
    <div className="max-h-[45dvh] space-y-2 overflow-y-auto border-t bg-blue-50/60 px-5 py-3 text-xs leading-relaxed" data-slot="line-flex-test-help">
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-medium">テスト送信とは？</p>
        <button type="button" className="text-muted-foreground hover:underline" onClick={onClose}>
          閉じる
        </button>
      </div>
      <p>作ったメッセージを、お客様に出す前に、実際の LINE のトークで見え方を確かめるための機能です。</p>
      <dl className="space-y-2">
        <div>
          <dt className="font-medium">だれに送られる？</dt>
          <dd className="pl-3">
            「テスト送信」を押したあとに <span className="font-medium">自分で選んだ 1 人だけ</span> です。ほかのお客様には送られません。
            送り主は、この店舗の公式 LINE です（公式 LINE のトークに届きます）。
          </dd>
        </div>
        <div>
          <dt className="font-medium">自分のスマホに送るには？</dt>
          <dd className="pl-3">
            自分の LINE で、この店舗の公式 LINE を友だち追加して、トークで何かひとこと送ってください（スタンプでも大丈夫です）。
            少しすると、送信先の一覧に自分の LINE の名前が出ます。出ないときは、名前で検索してください。
          </dd>
        </div>
        <div>
          <dt className="font-medium">何が送られる？</dt>
          <dd className="pl-3">
            <span className="font-medium">最後に保存した内容</span> です。「送る内容の並び」に入っているものが、上から順に全部（{count > 1 ? 'いまの並びは ' + count + ' 通' : '最大 5 通'}）、クイックリプライも付いて届きます。
            画面で直しただけで、まだ保存していない変更は入りません。
            {unsaved && <span className="mt-1 block rounded bg-amber-100 px-2 py-1 text-amber-900">このメッセージはまだ保存していないので、テスト送信できません。先に「保存」を押してください。</span>}
            {!unsaved && dirty && <span className="mt-1 block rounded bg-amber-100 px-2 py-1 text-amber-900">いま、保存していない変更があります。先に「更新」を押すと、直した内容で送れます。</span>}
          </dd>
        </div>
        <div>
          <dt className="font-medium">本番と同じ？</dt>
          <dd className="pl-3">
            見た目とボタンの動きは、お客様に届くものと同じです。そのため、届いたメッセージのボタンを押すと <span className="font-medium">タップ数に数えられ</span>、
            分岐のボタン・クイックリプライを押すと <span className="font-medium">回答の記録に残り、タグも付きます</span>。
            「有効」が OFF のメッセージや、キーワードを決めていないメッセージでも、テスト送信はできます。
          </dd>
        </div>
        <div>
          <dt className="font-medium">通数は使う？</dt>
          <dd className="pl-3">公式 LINE の無料メッセージの通数を、1 回の送信につき 1 通使います（何通かまとめて送っても、1 人に 1 回なら 1 通ぶんです）。</dd>
        </div>
        <div>
          <dt className="font-medium">送れないときは？</dt>
          <dd className="pl-3">
            その人が公式 LINE をブロックしている・今月の通数の上限に達している・この店舗のチャネルアクセストークンが登録されていない、のどれかのことが多いです。理由は、送ったときに画面に出るお知らせで分かります。
          </dd>
        </div>
      </dl>
    </div>
  );
}
