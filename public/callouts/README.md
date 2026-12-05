# 荷官行动喊话（真人录音）

`callouts.js` 播放本目录下的英文行动词：`fold` / `check` / `call` / `bet` / `raise` / `all-in` / `small-blind` / `big-blind`。

当前仓库里的 wav **偏合成质感**，计划换成真人荷官录音。可替换同名文件，无需改代码。

## 推荐素材（真人 / 可商用）

1. **Poker Dealer voice pack（B. Patrick / itch.io）**  
   https://b-patrick.itch.io/poker-dealer-voice-pack  
   - 约 1000+ 条真人荷官用语（含 fold / check / call / raise / all-in 等）  
   - 作者声明 royalty-free perpetual use  
   - 下载后把对应短词裁剪/导出为 mono wav，覆盖本目录同名文件即可  

2. **MYFREESOUNDS · Daniel Tue（CC0）**  
   - [Fold](https://myfreesounds.com/sounds/studio-fold)  
   - [Call](https://myfreesounds.com/sounds/studio-call)  
   - [All In](https://myfreesounds.com/sounds/studio-all-in)  
   - 需登录下载；不全（缺完整 check/bet/blinds 套），可作部分替换  

请勿使用 Xbox / 商业在线扑克客户端拆包音效（版权不清）。

## 替换约定

- 文件名保持与 `src/audio/callouts.js` 中 `FILE` 映射一致  
- 建议：mono、16-bit PCM、22.05kHz 或 44.1kHz、时长约 0.3–1.2s  
- 替换后硬刷新浏览器缓存再听  
