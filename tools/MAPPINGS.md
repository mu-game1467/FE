# データ抽出マッピング（Game8 育成シミュレーターJSON → このサイトのJSON）

元データ: <https://assets.game8.jp/tools/script_template/fe_banshisenko_ikusei_sim.json>
（ゲームエイト「FE 万紫千紅」の育成シミュレーターが内部で使う静的JSON。列名は `col_1` … のように不透明で、
ページ上に定義は無い。そのため **実際のページ表示と突き合わせて** 意味を特定した。）

再生成: `powershell -ExecutionPolicy Bypass -File tools\build-from-game8.ps1 -Download`

## 取得元の一覧

| 取得元 | 対象 | ツール |
|--------|------|--------|
| Game8 | キャラクター・兵種・加入条件・技能・血印 | `tools/build-from-game8.ps1` |
| GameWith | 武器・戦技・魔法 | `tools/build-from-gamewith.ps1` |
| AppMedia | 武器・戦技（GameWith の補完用） | `tools/fetch-pages.ps1` |
| PegasusKnight | 装備・兵種・ユニット | `tools/fetch-pages.ps1` |

HTML の取得は `tools\fetch-pages.ps1` が一括で行う。新しいサイトを足すときは
その `$SOURCES` に1行追加し、抽出規則を `build-from-*.ps1` に足す。

### PegasusKnight について

<https://www.pegasusknight.com/wiki/fe18/>（PukiWiki）を登録済みだが、
2026-10 時点で **装備・アイテム・武器・戦技・魔法のページが未作成**（`?cmd=edit&page=...` が返る）。
ユニット一覧・成長率・加入・離脱・兵種一覧・評価・会話集のみ存在する。
ページが追加されたら `tools\fetch-pages.ps1` の `$SOURCES` に id を入れて使う。

## GameWith 由来のデータ（武器・戦技・魔法）

元データ: <https://gamewith.jp/fefw/574424>（魔法）、`/573032`（戦技）、`/576859`（武器）

各ページはカード一覧を `<li data-id="..." data-name="..." data-filter="...">` で持ち、
`data-filter` の最初が系統、以降が系統内の分類を表す。カード内の項目名
（`威力` `命中` など）は `<div text="...">`、見出し付きの小区画は `<div class="_label-N">` で得られる。

| ファイル | 件数 | 主なキー |
|----------|------|----------|
| `weapons.json` | 99 | `kind` `cursed` `power` `hit` `crit` `curse_power` `weight` `avoid` `range` `required` `durability` `price` `shop` `effect` |
| `arts.json` | 368 | `skill` `special` `cost` `power` `hit` `crit` `range` `target` `effect` `requires` `learnable` |
| `magic.json` | 45 | `element` `kind` `power` `hit` `crit` `avoid` `weight` `range` `uses` `effect` `learnable` |

系統はページ内の日本語表記をそのまま使う（`wp1`=剣術 … `wp8`=黒魔術）。
武器の `kind` は戦技ページの `alt` 属性から取る。文字はページ由来なので
コードポイントを手書きしない（誤字が出る）。

### characters.json の magic_ranks

`magic.json` の `learnable`（キャラ名＋条件）をキャラ単位でまとめたもの。
1キャラが複数のLvで現れることがある（カイは 黒魔術D/C/B/A/S）。
これは「そのLvで習得できる魔法がある」意味なので、**単一値ではなくリスト**で保持する。

キャラ詳細の画面は `magic.json` の `learnable` を直接見て一覧を出すため、この
キー自体は表示に使っていない。Lv をまとめて見たいときなどに使える索引として残す。

条件の値は GameWith 側が唯一の典拠。既存の `usable_skills` はLvを持たないため照合できない。
既存の `characters.json` の他フィールドは一切変更していない。

#### 白魔術・闇魔術の習得条件の修正

GameWith は白魔術・闇魔術の習得条件にも「黒魔術Lv」と記しており、体系が合わない
（白魔術の使い手は黒魔術の技能を持たない）。AppMedia にはこの記載が無く裏取りできない。
Game8 側の同じ魔法のページ（例: <https://game8.jp/fe-banshisenko/818755> のリザイア）は
「白魔術」と記しており、習得キャラも GameWith と9名すべて一致する。
よって `tools/build-from-gamewith.ps1` で、系統が黒魔術でない magic の習得条件の
先頭語を「黒魔術」から「白魔術」に読み替えて出力している。黒魔術自身の記載は変えない。

## グループ（`db_data` の単位）

| id | 内容 | 件数 |
|----|------|------|
| 23026 | キャラクター（成長率・技能・血印・声優など） | 76（うち成長率あり 67） |
| 23028 | 加入条件（ルート別 11列ブロック × 4ルート + 救世主編） | 74 |
| 23029 | 兵種（クラス） | 60 |
| 23030 | 個人スキル・血印・ルーツ・ブレイズ系 | 137 |
| 23049 | 登場時の兵種・レベル・ステータス | 76 |

## ステータス列の並び順

`col_20`–`col_28`（キャラクター）と `col_3`–`col_11`（兵種）の並びは同じ。

`HP, 力, 魔力, 速さ, 技, 守備, 魔防, 幸運, 魅力`

検証: カイのキャラページ（<https://game8.jp/fe-banshisenko/816414>）の「成長値」表は
`HP 45 / 力 45 / 魔力 40 / 速さ 45 / 技 45 / 守備 35 / 魔防 35 / 幸運 40 / 魅力 40`、
DB 側の `col_20..col_28` が `45,45,40,45,45,35,35,40,40` で一致。
`col_29` は合計値（レダ 370 = 40+35+35+65+50+30+35+25+50）で全件一致をスクリプトが検証する。

## キャラクター (23026)

| 列 | 出力キー | 内容 |
|----|----------|------|
| col_3 | `gender` | 性別 |
| col_5 / col_6 / col_8 | `blaze_type` / `blaze_skill` / `blaze_arts` | ブレイズタイプ・スキル・制御（該当9名のみ。`col_7` は未同定のため不使用） |
| col_10 | `personal_skill.name` | 個人スキル名 → 23030 から効果文を解決 |
| col_10 | `blocked_move_types[]` | 個人スキルの効果文にある「○○の兵種になれない」制約。該当2名のみ（ゴライアス/オルヘル）。`data/classes.json` の `move_type` と部分一致で判定するため、`騎兵・重装` のような複合値も対象になる。`move_type` は Game8 の `col_33` をそのまま保持しており、ゲーム内用語の「騎兵」は当サイトの「騎乗」と「騎兵」の両方に相当するため、3種類すべてを列挙している |
| （手作業） | `class_fixed` / `facility_unavailable` / `level_fixed` | 兵種変更と各種施設の利用ができない5名（アウロラ＝ザ・トライデント、ジュラ／スミルノス＝ジ・アヴァタール、タホウニア＝バトルマスター、クラプカ＝ガーディアン）に `class_fixed: true` と `facility_unavailable: true`。神位3名（アウロラ／ジュラ／スミルノス）はレベルも固定のため `level_fixed: true` も付ける。Game8の元JSONに無い情報なので、`tools/build-from-game8.ps1` の `$ClassFixedNames` / `$LevelFixedNames` に名前を手作業で列挙している（BOM無しps1はANSI読みされるため、既存の `U` 関数でコードポイントから名前を作る）。表示側は `app.js` の `classUnavailable()` が加入時兵種以外を除外し、おすすめ兵種・各兵種成長率・兵種詳細のおすすめキャラクター／成長率・成長確認の兵種追加へ一貫して効く。レベル固定3名は成長確認の対象からも外れる |
| （兵種側） | `excluded_genders[]` | 兵種の性別制約。該当2兵種のみ（天翼兵/聖天翼兵 → `["男"]`）。キャラクターの `gender` と照合する。`gender` が未設定（救世主）はどちらも除外しない |
| col_11 | `blood_seals[]` | 血印名（`:` 区切り）→ 23030 から効果文を解決 |
| col_12 / col_13 / col_14 | `forte_skills` / `usable_skills` / `weak_skills` | 得意 / 使用可能 / 苦手 技能 |
| col_20–28 | `growth_rates.*` | 成長率（下記並び順） |
| col_29 | `growth_rates.total` | 成長合計 |
| col_30 | `favorites` | 好きなもの |
| col_59 | `voice_actor` | 声優 |

未使用（内容＝記事本文／未同定）: `col_1` `col_2` `col_4` `col_7` `col_31` `col_32` `col_40` `col_41`
`col_45`–`col_49`（おすすめ兵種）`col_50`（ルート）`col_51`（解説文）`col_52` `col_53`（評価）
`col_54`–`col_58` `col_60`（声優の出演歴）`l_col_1`–`l_col_3`（関連ページ）。
※「名前 → 効果文」の対応は全件23030に解決できることで自動検証している。

## 加入条件 (23028) — ルート別11列ブロック

| ブロック | 列 | ルート |
|----------|-----|--------|
| A | 1–11 | カイ編 |
| B | 12–22 | ディートリヒ編 |
| C | 23–33 | セオドラ編 |
| D | 34–44 | レダ編 |
| E | 45–50 | 救世主編 |

ブロック先頭からのオフセット:

| オフセット | 内容 |
|------------|------|
| +0 | 加入方式（ストーリー / スカウト / 対象外） |
| +1 | 部（第1部 など） |
| +2 | 章・区分（7章、5区分 など） |
| +6 | 場所（帝都ダグシオン など） |
| +7 | 支援レベル |
| +8 | 名声レベル |
| +10 | 交渉などの付帯条件 |
| +5 | 救世主編のみ：加入タイミングの文言 |

検証: スカウト条件ページ（<https://game8.jp/fe-banshisenko/816618>）の早見表と
イニオニ（カイ編 支援3/名声8、ディートリヒ編 3/8、セオドラ編 1/9）が一致することを確認済み。

## 兵種 (23029)

| 列 | 出力キー | 内容 |
|----|----------|------|
| col_1 | `tier` | 階級（基本職〜神将職） |
| col_3–11 | `growth_bonus.*` | 成長ボーナス（ステータスと同じ並び順） |
| col_33 / col_34 | `move_type` / `movement` | 移動タイプ / 移動力（猟兵4、軽騎兵6、ザ・キャバリアー8） |
| col_35 | `usable_skills` | 使用可能技能 |
| col_36 / col_37 | `class_skill` / `master_skill` | 兵種スキル / マスタースキル |
| col_38 | `description` | 説明 |
| col_39 | `tp` | TP（初級30、中級60、最上級160） |
| col_40 | `weapon_exp_bonus` | 熟練度ボーナス（例: 槍+1、騎乗+2） |
| col_41 | `unlock_item` | 解放に必要な手形など |
| col_42–47 | `required_skills` | 主要技能とランク（軽騎兵 = 馬術D、ザ・キャバリアー = 馬術A） |
| col_48–55 | `skill_caps` | 選択技能（初級D / 中級C / 最上級A / 神将S） |
| col_60 | `unlock_note` | 解放条件の補足 |

## スキル・血印・ルーツ (23030)

| 列 | 内容 |
|----|------|
| col_1 | 種別（個人スキル / 血印 / ルーツ / ブレイズアーツ / ブレイズスキル / ブレイズタイプ / ブレイズ制御） |
| col_2 | 保有者（`:` 区切り） |
| col_10 | 効果 |
| col_11–16 | ブレイズアーツのみ：習得条件 / 威力 / 射程 / 命中 / 必殺 / 能力補正 |

`col_11`–`col_16` は `build-from-game8.ps1` が読み取る実装になっているが、
出力される `data/skills.json` には `obtain` `power` `range` `hit` `critical`
`stat_bonus` のキーが **1 件も現れない**。つまりマッピングの抜けではなく、
Game8 側の元 JSON に数値が入っていない（または空の）ため空欄になっている。
取り直す必要があれば `-Download` で再取得し、上記キーの有無を確認すること。
画面側（`app.js` の `blazeValueNote`）は数値が無いときだけ理由を明示する。

出力先の `skills.json` には、ここから得た 137 件に、兵種グループから取った
兵種スキル・マスタースキル 114 件と、手作業で追加した兵種スキル詳細 60 件を加えた計 311 件を収録。

## 登場時ステータス (23049)

`col_1` = 登場兵種、`col_2` = 登場レベル（主人公と1章加入は1、8章加入は8、12章は12、23章は23、45章は45）、
`col_3`–`col_11` = ステータス（並び順は上記と同じ）。

### 追加キャラ4名の習得データ（手作業補完）

アウロラ／ジュラ／スミルノス／アンナは GameWith の習得者一覧に載っていないため、
`magic.json` / `arts.json` / `class_skills.json` の `learnable` と
`characters.json` の `magic_ranks` / `usable_skills` を手作業で補完した
（2026-12-28）。出典は AppMedia の各キャラページ（神位3名は初期習得一覧）と
天馬騎士団Wiki のユニット/アンナ（習得スキル・戦技・魔法の表）。

- 神位3名はレベル・技能固定で加入時に全て覚えているため、条件は
  「白魔術初期」「槍術初期」「歩兵初期」等の初期表記に統一した。
- アンナは通常キャラと同じ技能ランク条件（黒魔術D〜A 等）。
- `arts.json` の「魔法指揮++」はエントリ自体が無かったため追加した
  （効果は天馬騎士団Wiki 戦技/指揮術・重装術。戦技は368件）。
- `class_skills.json` は移動系（歩兵・馬・重装・飛行）のみ収録する既存方針に
  合わせ、指揮術の陣形・戦術系スキルは入れていない。
- `build-from-gamewith.ps1` は再生成時に既存JSONからこの4名の `learnable` 行と
  手作業エントリを保持する（`Preserve-ManualLearners`）。
  `class_skills.json` には生成スクリプトが無いため、手作業分はそのまま残る。
