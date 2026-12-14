# Referee Flow for Taekwondo

テコンドー大会の審判委員長が、審判員を試合ごとに配置するアプリです。登録した審判員から条件に合う組み合わせをアプリが提案し、委員長が確かめて決めます。決まった割り当ては、審判控室のモニターと審判員のスマホに番号で出ます。

- **試合の進み具合は [Court Flow](https://github.com/daisuke4962/court-flow) から読み込みます。** Court Flow を使わない大会では、対戦表（Excel・CSV）を読み込んで進めます。
- **会場の Wi-Fi だけで動きます。** インターネットもアカウントもいりません。
- キョルギ（CR・J・TA・RJ）とプムセ（主審・審判員・待機の審判）の両方を扱います。
- 非公式・練習寄りの大会のためのものです。Windows 用です。

[English below](#english)

---

## はじめに：インストール

1. [最新版のページ](https://github.com/daisuke4962/referee-flow/releases/latest)から `RefereeFlow-Setup-<版>.exe` をダウンロードして開きます（ほかの2つのファイルはアプリ自身が使うものです）。
2. 「Windows によって PC が保護されました」と出たら、「詳細情報」→「実行」を押します。署名にはお金がかかるため署名をしておらず、最初の一度だけ出ます。
3. デスクトップの **Referee Flow** から開きます。
4. 初めて開いたとき、Windows が「ネットワークへのアクセスを許可しますか」と尋ねます。**「プライベート ネットワーク」にチェックを入れて許可**してください。許可しないと、モニターやスマホがつながりません。

> 会場の Wi-Fi が「パブリック ネットワーク」になっていると、スマホからつながらないことがあります。Windows の設定 →「ネットワークとインターネット」→ その Wi-Fi のプロパティで「プライベート ネットワーク」に切り替えてください。

Court Flow と同じパソコンで同時に使えます（Court Flow は 8790、Referee Flow は 8792 を使います）。Court Flow は、選手の国籍と審判向けの読み出しに対応した版（0.3.0 以降）が要ります。

## 大会の準備（前日まで）

左のメニューの下の方から進めます。

1. **大会の設定**
   - **大会の種類**：「公式大会」か「オープン大会」を選ぶと、下の設定がその形になります。そのあと一つずつ変えられます。
     - 公式大会：試合ごとに委員長が決めます。国籍を「必ず」避け、モニターとスマホには番号だけを出します。
     - オープン大会：審判をコートに固定し、何も避けません。番号と名前を出します。
   - **割り当ての決め方**：「試合ごと」か「コート固定」か。コート固定では、各コートのコート長が自分のコートの役割を決めます。
   - **種目と役割**：J の人数、TA と RJ を置くか、プムセの審判団の人数と待機の審判。**「コートや回戦で人数を変える」**で、たとえば準決勝から J を3人にできます。
   - **避ける条件**：選手と同じ国籍・所属・地域の審判、同じ審判団の国籍の重なりを、それぞれ「必ず」「なるべく」「見ない」から選びます。
   - **先の試合**：各コートで何試合先まで審判を入れておくか、何試合先で確定してモニターとスマホに出すか。
   - **モニターとスマホの表示**：「番号だけ」か「番号と名前」か。
2. **審判員の名簿**：名簿（Excel・CSV）を読み込むか、手で入れます。番号、名前（日本語とローマ字）、国籍（JPN などの3文字）、ランク、所属・地域、出る日と抜ける時間、しない役割を持てます。前の大会の名簿から引き継ぐこともできます。
3. **コートの組**（コート固定のときだけ）：「自動で分ける」で、人数をそろえ国籍が偏らないように分けます。手で移すこともでき、午後から組を変えるなら時刻を入れて組を足します。
4. **端末と画面**：スマホ用の QR コードを印刷して審判控室に貼っておけます。コート固定の場合は、下記の手順でコート長の端末も登録してください。

### コート長の端末を登録する

**v0.1.1 以前から更新する場合、コート長用の QR コードは再発行・再印刷が必要です。** 審判員のスマホ用とモニター用の閲覧コードは、接続先が同じならそのまま使えます。

1. 委員長の PC で対象の大会を開き、「コート固定」を選びます。「コートの組」または試合の読み込み先を設定し、「端末と画面」でコート番号を確認します。
2. コート長ごとに「役割変更」「手動確定」「次の試合へ」を選びます。「次の試合へ」は対戦表を読み込んだ場合に使います。すべて外すと閲覧だけになります。権限の変更は接続中の端末にも反映され、QR コードの読み直しは不要です。
3. コート長は会場の Wi-Fi に接続し、担当の QR コードをいつも使うブラウザーで読み取ります。最初に読み取ったブラウザーが自動登録されます。委員長の PC で「登録済み」と端末 ID を確認してください。同じコートで複数台使うときは「端末を追加」で別々の QR コードを発行します。
4. 端末を紛失した場合やブラウザーを変えた場合は、その端末の「QR再発行」を押し、新しいコードを渡します。再発行すると古い端末は切断されます。追加した端末は「削除」でも無効にできます。「全端末のQRを再発行」は開いている大会のコート長全員に影響します。

大会を切り替えると、前の大会の端末は切断されます。元の大会に戻ったら、同じブラウザーでその大会のコードを読み直してください。新規大会で名簿や設定を引き継いでも認証情報は引き継ぎません。

登録は端末のブラウザーと接続先アドレスに紐づきます。プライベートブラウズを避け、保存データを消さないでください。PC の IP アドレスが変わった場合など、登録済みのブラウザーで再接続できないときは個別に再発行してください。会場内の通信は HTTP です。信頼できる運営用ネットワークを使い、未登録の QR コードは担当者にだけ渡してください。

新しい大会は、右上の「大会の記録」→「新しい大会」で始めます。前の大会の記録はそのまま残ります。

## 大会当日

- **試合の読み込み先**：「当日の割り当て」→「試合の読み込み先」で、Court Flow のアドレスを入れます（同じパソコンなら `http://localhost:8790`）。Court Flow を使わない大会は、対戦表を読み込み、試合が終わるたびに「次の試合へ」を押します。
- **当日の割り当て**：コートごとに、今の試合と先の試合の審判が並びます。アプリは各コートの先の試合を自動で埋め、決めた試合数より近づいた試合を**確定**します。確定した試合がモニターとスマホに出ます。
  - 役割を押すと、全員の候補と、それぞれ気をつけること（国籍、時間の重なり、休憩中など）が出ます。確定前に選んだ人は 📌 で固定され、アプリは動かしません。
  - 確定した試合を変えると、モニターとスマホに「変更」と出て、その審判員のスマホは音と振動で知らせます。
  - 確定した試合で守れない条件が出たら（選手が決まった、審判が休憩に入った など）、上に赤く知らせます。
  - 必須の役割が空いている試合や、他コートと時間が重なる試合は、手動でも確定できません。名簿や出席を直すと案を再計算します。📌 で空欄を固定した場合は固定を解除してください。プムセの待機枠は空けておけます。
  - 試合が延びたときは、開始予定時刻を迎えた各コートの先頭の試合を進行中とみなします。先に進行中になった試合を優先し、後の試合で重なった役割だけ代役を探します。代役がいなければ後の試合は案に戻ります。別コートへの移動時間は終了を読み取ってから確保します。実際の開始時刻は取得できないため、変更の表示と現場の進行を照合してください。
- **出席と回数**：審判員ごとに「出席」「休憩中」「抜けた」を切り替えます。休憩中と抜けた人は、これからの試合に入りません。担当回数（役割ごと）も見られ、CSV に保存できます。
- **モニター**：「端末と画面」→「このパソコンで開く」。パソコンに2台目の画面（テレビやプロジェクター）がつながっていれば、そちらに全画面で出ます。F11 で全画面の切り替え、Esc で戻ります。別のパソコンのブラウザで開くこともできます。
- **審判員のスマホ**：QR コードを読み、自分の番号を入れると、次に入るコート・試合番号・役割と、あと何試合かが出ます。画面を開いたままにしておきます。
- **コート長の端末**（コート固定のとき）：割り当てられたコートで、委員長から許可された操作ができます。名簿、出欠、コートの組、大会設定、終了した試合の修正は委員長が行います。

### Court Flow とつながらないとき・アプリで確定できないとき

- Court Flow とつながらないあいだは、試合が終わったかどうか分からないため、アプリは自分では確定しません。始まる試合は、案のカードの **「確定する」** で委員長が手で確定します。つながり直すと、終わった試合は自動で「終了」になります。
- それでも間に合わないときは、紙で進めてかまいません。紙で進めた試合は、あとで **「試合の記録」→「手で進めた試合を記録する」** で、試合番号と役割ごとの番号を書き入れると担当回数に入ります。終わった試合の審判の直しも「試合の記録」でできます。

## 記録

- 大会の記録は `%APPDATA%\Referee Flow\data` にあります（メニューの「記録のフォルダ」）。変更のたびにすぐディスクに書かれるので、パソコンやアプリが止まっても、開き直せば止まる前の状態に戻ります。
- アプリを更新しても記録は消えません。

## 更新

インターネットにつながっていれば、起動したときに新しい版がないか確かめ、あれば尋ねます。**勝手にダウンロードはしません。** 大会の最中なら「あとで」を選んでください。次に開いたときにまた尋ねます。メニューの「更新を確認」からも確かめられます。

## 困ったとき

- **「ポート 8792 が使われています」**：Referee Flow がもう一つ動いています。そちらを閉じてください。
- **スマホやモニターがつながらない**：本部のパソコンと同じ Wi-Fi か、ファイアウォールで「プライベート ネットワーク」を許可したか、Wi-Fi が「パブリック」になっていないかを確かめます。「端末と画面」でアドレスが複数あるときは、会場の Wi-Fi のものを選びます。
- **「Court Flow につながりません」**：Court Flow が開いているか、「試合の読み込み先」のアドレスが合っているかを確かめます。
- **「この Court Flow は審判の割り当てに対応していません」**：Court Flow を新しい版にしてください。
- **開かない・おかしい**：メニューの「ログ」を開いて、その内容を添えて知らせてください。

---

<a id="english"></a>

## English

Referee Flow places referees bout by bout at a taekwondo tournament. The referee committee chair keeps a roster; the app proposes panels that keep the tournament's conditions, and the chair checks and decides. Confirmed panels appear by roster number on the referee room's monitor and on each referee's phone. The bouts and their progress come from [Court Flow](https://github.com/daisuke4962/court-flow) over the venue's network, or from a bout sheet (Excel/CSV) moved on by hand. Kyorugi (CR, J, TA, RJ) and poomsae (referee, judges, standby judges). No account and no internet needed. Made for unofficial and practice-minded tournaments. Windows only.

**Install.** Download `RefereeFlow-Setup-<version>.exe` from the [latest release](https://github.com/daisuke4962/referee-flow/releases/latest) and run it. The installer is not signed, so Windows SmartScreen warns the first time: choose "More info", then "Run anyway". On first start, **allow the app on private networks**, or the monitor and phones cannot connect. It runs beside Court Flow on the same PC (ports 8790 and 8792). It needs a Court Flow that sends nationalities and the referee feed (0.3.0 or later).

**Before the day:** tournament settings (official or open, per-bout or court-fixed placement, roles, with different numbers by court or from a round on, the conditions and how strictly each is kept, how far ahead to plan and confirm, numbers only or with names), the roster (from a sheet, by hand, or from an earlier tournament), court teams (court-fixed mode), and the QR codes under "Devices and screens".

**On the day** point "Assignments today" at Court Flow or load a bout sheet. The app fills each court's coming bouts and confirms them as they come close. Tap a role to check candidates. Changes to confirmed panels appear on the screens and trigger phone alerts. "Attendance and counts" shows attendance and exports counts by role. Open the monitor on a second display with "Open on this PC". Referees scan the phone QR code and enter their number.

**Court chiefs** need new QR codes when upgrading from v0.1.1 or earlier. In court-fixed mode, open "Devices and screens" and give each device its own code. The first browser to scan it registers for that tournament and court. Use the same browser and address to reconnect. Keep the codes private and use a trusted network because the venue connection uses HTTP. The chair can allow role changes, manual confirmation and advancing a bout sheet separately. Clear all permissions for view-only access. Reissuing a code disconnects that device. Switching tournaments disconnects the previous tournament’s devices. The public monitor and phone codes are unchanged.

**Vacancies and delays.** Fill required roles and resolve time conflicts before confirming. Standby roles may stay empty. The app treats a court's first bout as running once its estimated start arrives. If a bout runs late, the earlier panel takes priority. The app replaces the conflicting referee on the later panel or returns that panel to a proposal if nobody can fill the role. Travel time starts when the finish is received. Check the changes against the actual starts on court.

**When the app cannot confirm.** While Court Flow is out of reach the app confirms nothing by itself; the chair confirms bouts by hand with "Confirm" on their cards. If even that is not possible, run the bouts on paper and write them in afterwards under "Bout record" → "Record a bout run by hand", so they count.

**Records** live in `%APPDATA%\Referee Flow\data` (menu: Record folder). Every change is on disk before it is confirmed, so a restart carries on where it stopped, and updates never touch the records. **Updates** are offered when the app starts with the internet available; nothing downloads unless you agree. **Trouble:** "Port 8792 is already in use" means another copy is running. If devices cannot connect, check the Wi-Fi and that the firewall allows the app on private networks. Otherwise, open the log from the menu and send it along.

## Running from source

Needs [Node.js](https://nodejs.org/) 22.18 or later (the tests run TypeScript directly).

```
npm install
npm run build
npm start            # the server alone, on http://localhost:8792/
npm run desktop      # the desktop app
npm run dist         # the installer, in apps/desktop/release/upload
npm test
npm run daysim       # a whole simulated day against Court Flow (its folder must sit next to this one)
```

## Licence

MIT (see `LICENSE`).
