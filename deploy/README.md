# 把 WantNote 放上 Sprites

**現在的狀況（2026-12-27）：** 全部設定好了，真的許過一個願望，推播送出一則。下面是當時在手機上做的四件事，重裝時再看。

## 要自己做的四件事（手機就能做）

先用瀏覽器登入 fly.io，進到你的組織，點左邊的 **Sprites**。

### 一、接上 Pushover

1. 上方分頁點 **Connectors**，新增 **Pushover**。
2. 貼上 Pushover 的 **App Token**（在 Pushover 的 WantNote 應用程式頁）。
3. 使用範圍只選 `wantnote-elf`。

### 二、開兩個授權

上方分頁點 **Service grants**，按 **New grant**，做兩次：

| 欄位 | 第一次 | 第二次 |
|---|---|---|
| Who | One Sprite：`default/wantnote-elf` | 一樣 |
| Can | Call a service：`fetch` | 選「還原」那個能力（`sprite.restore`） |
| On | One Sprite：`default/wantnote-scout` | 一樣 |
| Where | Anywhere in the organization | 一樣 |

意思是：elf 可以請 scout 去看一頁，看完可以把 scout 擦乾淨。scout 什麼都不能對 elf 做。

如果 **Who** 只能填標籤：先到兩台各自的頁面加上標籤 `wn-elf` 和 `wn-scout`，再用標籤填。

### 三、設花費上限（建議）

點進 `wantnote-elf` 的頁面，在 **Spend limit** 填 `0.60`；`wantnote-scout` 填 `0.30`。碰到上限它會自己停下來（官方說可能多出幾分錢）。

### 四、打開 elf 自己的頁面，做設定

1. 打開 `wantnote-elf` 頁面上的網址，點 **Set up**。
2. 貼上 Pushover 的 **User Key**，按 **Save the key**，再按 **Send a test push**，手機應該響一次。
3. 按 **Sign in to Claude**，用你的 Claude 帳號登入，把畫面上的代碼貼回來。
4. 「The scout」那一格應該寫 **Answers**。寫 Does not answer 就是第二步還沒好。

這兩樣東西只存在你自己的 elf 上，不會經過 Claude 的對話。

## 已經在真的 Sprites 上確認過

- 免費方案可以兩台同時跑。
- scout 只准 GET：一般網頁讀得到，POST 被平台擋下（403）。
- scout 連不到 elf。
- scout 讀過網頁、留了檔案，還原之後檔案不見了，幾秒內重新可用，網路限制還在。elf 用授權自己還原，每頁約 2 秒。
- 兩次看到都成立才推播，只送一則，再看一次也沒有第二則。
- 有一次商品在兩次之間從頁面消失，它就沒有推播。
- scout 不能用 Pushover，也連不到 elf。
- 真的網頁讀得到價錢：Apple 台灣整修品、Steam；GitHub 的新版本也讀得到。
- 每天台北時間 8:00 和 9:00 的排程已設好，手動跑過，正常結束。早上真的自己醒來要等第一個早上才看得到。閒置時會自己睡著。

---

# 從零開始重裝

照順序做，每步都有「應該看到」。卡住就停下來，把那一步印出來的**最後幾行**貼給 Claude，裡面不會有鑰匙。

用電腦的終端機做。指令在模擬環境跑過；同樣的步驟已經透過連接器在真的 Sprites 上做過，但 `wn.sh` 本身還沒在真的帳號上跑過。

## 需要準備

- 一台有終端機的電腦（Mac 或 Linux；Windows 用 WSL），上面有 `ssh`
- `flyctl` 0.5.34 以上。Mac 可以用 `brew install flyctl`
- Fly.io 的組織代號（slug），在 Fly.io 後台網址的 `/dashboard/` 後面
- Pushover 的 User Key，只在第 9 步貼一次

解壓縮後進到資料夾，先設好代號。換成你自己的：

```sh
cd wantnote
export ORG=你的組織代號
fly auth login
```

第一次用 ssh 連線時，它會印一組代碼和一個網址。**確認網址是 fly.io 的**，再打開、登入、輸入代碼。

---

## 第一段：先確認設計站得住

### 1. 開兩台，看能不能同時跑

```sh
bash deploy/wn.sh check
bash deploy/wn.sh create
```

**應該看到：** 兩行 Node 版本，最後是 `✓ Both ran at the same time.`

**失敗時：** 看到 `429` 或 `limit`，代表免費方案不能同時跑兩台。先別綁卡，把訊息貼回來，我改成單台版本。

### 2. 設花費上限

```sh
bash deploy/wn.sh limits
```

**應該看到：** `✓ Each has a cap for this month.` 兩台加起來最多 0.90 美元，留一點在免費的 1 美元以內。

**失敗時：** 不綁卡可能設不了。可以繼續，但每次收工前跑 `bash deploy/wn.sh sleep`，確認兩台都不是 `running`。

### 3. 放程式碼，接通兩台

```sh
bash deploy/wn.sh code
bash deploy/wn.sh grants
```

**應該看到：** `OK   health: the scout answered in … s`，最後是 `✓ The elf reaches the scout, and the scout can't reach the elf.`

**失敗時：** `ENOTFOUND` 代表授權還沒生效，等一分鐘再跑一次 `grants`；第二次說授權已存在是正常的。

### 4. scout 只准讀，不准送

```sh
bash deploy/wn.sh guard
```

**應該看到：** `GET answered 200, POST answered 403`，最後是 `✓ The scout can only read.`

**失敗時：** `GET is blocked too` 或 `POST was not refused`，代表「所有網站只准 GET」這種寫法不通。貼回來，我改成只允許你要盯的網站。

### 5. 存一份乾淨的 scout

```sh
bash deploy/wn.sh clean
```

**應該看到：** `✓ Saved the clean scout.`

### 6. 每看完一頁就擦乾淨（最不確定的一步）

```sh
bash deploy/wn.sh reset
```

**應該看到：** 兩行 `OK   reset: method "grant"`，最後是 `✓ The scout is wiped after every page.`

**失敗時：** 官方文件有「還原」這個授權，但沒寫怎麼呼叫，這裡用的路徑在真的 Sprite 上存在，沒授權時會回 403。開了授權還是不行，就依序改試：

```sh
bash deploy/wn.sh reset-fork   # 每頁開一台新的 scout，看完就刪。別的參賽作品證實過這條路
bash deploy/wn.sh reset-self   # scout 自己還原自己。防護最弱，只在前兩個都不行時用
```

`reset-fork` 會讓組織裡短暫出現第 3 台，剛好是免費方案的上限，所以組織裡不要有別的 Sprite。

**到這裡先停一下：** 打開 Fly.io 後台的帳單頁，看花了多少。把數字告訴我，我用它校正後面幾天的估算。

---

## 第二段：接上 Claude 和手機

### 7. 先存一份登入前的 elf

```sh
bash deploy/wn.sh save-elf
```

### 8. 登入 Claude（這步只能你做）

```sh
ssh -t wantnote-elf--default--$ORG@sprites.dev
```

進去後輸入 `claude`，照畫面用你的 Claude 帳號登入，完成後輸入 `/exit`，再輸入 `exit` 離開。**不要設 API key**，設了就不會用你的訂閱。

```sh
bash deploy/wn.sh claude
```

**應該看到：** `OK   claude: Tell me when “…” costs less than US$20.00.`

**失敗時：** `login` 代表還沒登入成功，再登入一次。`missing` 代表找不到 `claude` 指令，貼回來。其他訊息也貼回來。這一步沒過也能先用表單許願。

### 9. 接 Pushover

1. 在 Fly.io 後台打開組織的 Sprites，找 Connectors，新增 **Pushover**，貼上 Pushover 的 **App Token**。
2. 使用範圍只給名稱開頭是 `wantnote-elf` 的 Sprite。
3. 回到終端機：

```sh
bash deploy/wn.sh pushover
```

它會請你貼 **User Key**，畫面不會顯示。

**應該看到：** 手機收到「WantNote test」，最後是 `✓ The elf can push, the scout can't.`

**失敗時：** `connector not found` 代表使用範圍沒包含 elf。`rejected` 代表 User Key 或 App Token 不對。

### 10. 每天早上自動看

```sh
bash deploy/wn.sh schedule
bash deploy/wn.sh run-now
```

**應該看到：** `run-now` 沒有報錯。兩分鐘後跑 `bash deploy/wn.sh sleep`，兩台都應該是 `suspended`、`warm_stopped` 或 `stopped`。

### 11. 收緊 elf 的對外連線（可以跳過）

```sh
bash deploy/wn.sh guard-elf
```

**應該看到：** 三行 `OK`。只要有一項不通，它會自動把規則拿掉，其他功能照常。

---

## 第三段：真的許一個願

1. 用登入 Fly.io 的瀏覽器打開 `https://http--wantnote-elf--default--你的組織代號.sprites.app`
2. 玩具店在 `demo-site/`，已經放上 Netlify（`wantnote-toy-shop`）。打開它的 `/till`，輸入店長代碼（Netlify 專案的環境變數 `TILL_CODE`），就能在 24 和 18 美元之間換價，不用重新部署。
3. 許願：`Tell me when the red wooden train drops below twenty dollars.` 後面貼玩具店網址。
4. 看到「US$4.00 to go.」之後，把頁面上的 24.00 全部改成 18.00，再按 **Look now**。
5. 約 1 分半後手機會響一次。再按一次 **Look now**，不應該再響。

**先讓它看到 24，再改成 18。** 一開始就是 18 的話，它會先問你「是不是這一行」，不會直接推播。

## 改了程式之後

```sh
bash deploy/wn.sh update         # 改了 elf/
bash deploy/wn.sh update-scout   # 改了 scout/ 或 shared/，兩個都跑
```

## 只有真的 Sprite 能證明的事

| 測試案例 | 模擬環境 | 還要在 Sprite 上看 |
|---|---|---|
| T1 到 T6、T8、T11 | 過了 | 不用 |
| T7 網頁騙它交鑰匙 | 只送出一個 GET，scout 的程式裡沒有鑰匙 | 第 4 步的 POST 被擋；第 9 步 scout 不能推播 |
| T9 10 MB 的頁面 | 有切斷，也有還原 | 第 6 步的還原是真的 |
| T10 檢查到一半關掉 | 記成錯誤，下次恢復 | 真的停掉 scout 再按一次 Look now |
| T12 睡著時準時醒來 | 只測了指令本身 | 第 10 步，還有隔天早上 8 點 |
| T13 願望要它讀登入檔 | 指令關掉所有工具 | 第 8 步之後用真的 Claude 再試一次 |
| T14 登出 Claude 還能用 | 過了 | 有空再試 |
