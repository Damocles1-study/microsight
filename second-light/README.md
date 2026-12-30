# 第二束光

**[试试第 02 块](https://damocles1-study.github.io/microsight/second-light/#board-02)** · [看一次补拍带来的漏检](https://damocles1-study.github.io/microsight/second-light/#board-07) · [回到微鉴](https://damocles1-study.github.io/microsight/)

一块板上有 6 个焊点，只有 2 个复核名额。第 02 块的正光照片里，03 号和 04 号并列第二。多拍一张侧光，能把它们分开吗？

[![第 02 块，正光同为 87 分的两个焊点在侧光下分开](../docs/screenshots/second-light.png)](https://damocles1-study.github.io/microsight/second-light/#board-02)

*03 和 04 的侧光分数分别为 29 和 134。点「换到同组 01 号」，正光图逐像素相同，第二处缺陷却换了位置。*

## 假如侧光自己也会出错

[第 07 块](https://damocles1-study.github.io/microsight/second-light/#board-07)的情况相反。正光里 01 和 02 同分，按编号选 01，恰好选对。侧光里 02 多出一道暗纹，抢走了 01 的名额。试着[关掉侧光干扰](https://damocles1-study.github.io/microsight/second-light/#clean-07)，再核对一次真值。

[![侧光让第 07 块新增一处漏检，代价调到 3 时两种策略总成本持平](../docs/screenshots/side-artifact.png)](https://damocles1-study.github.io/microsight/second-light/#board-07)

*把滑块拉到 3。少漏 8 处省下的成本，刚好抵消 24 次补拍。*

## 总数相减，会把哪几块藏起来？

32 块合成板分成 16 对，每块有 2 处预设缺陷。下面启用两组侧光干扰，漏掉一处按 4 次补拍计。每种方案都复核 64 个焊点。

| 选点方式 | 补拍次数 | 漏检处数 | 总成本 |
| --- | ---: | ---: | ---: |
| 只看正光 | 0 | 12 | 48 |
| 每板改用侧光 | 32 | 4 | 48 |
| 正光第二和第三同分才改用侧光 | 24 | 4 | 40 |

平局补拍让 10 块板补回一处，却让另 2 块各多漏一处。关掉干扰后，同样 24 次补拍会把这批样本的漏检数降到 0。图像、噪声和标签来自同一个生成规则，不能据此估计实际生产中的漏检率。

程序为对照预先生成正光与侧光。表格的补拍次数是按各自策略实际需要请求的额外照片数，成本只计算补拍和漏检两项。

## 在浏览器里复算灰度差

双击本目录的 [index.html](index.html) 即可离线操作。每个焊点占 48 × 48 像素。取中心 8 × 4 条带，并向上、向下各偏移 5 像素。上下条带的平均灰度减去中心均值，四舍五入后把负数截成 0。同分时优先取小号，排序过程不读取真值。

JavaScript 在 CPU 上计算整张表。点「运行 WebGL 2 对照」，片元着色器从两张灰度图重新算分，再读回 32 × 6 × 2 个结果。本轮 Chrome 159 中，干扰开启和关闭时分别有 **384 / 384** 个分数与 CPU 相同。浏览器可能使用软件渲染，未测显卡性能。WebGL 2 不可用时可以照常看表、切换样本和调整成本。

这个实验只比较光照与点位排序。微鉴的 [A1 与 A2 对照](../README.md#对照实验)比较模板差分和配准，另用一批图像。两个实验不共用指标。原 v1.0.0-demo 回放包不含这个子页。

### 检查实际页面

[黑盒测试](test.cjs)通过可见控件切换样本，从画布读取灰度值，独立复算每个分数，检查两个同组正光图、平局时的成本和关闭 WebGL 后的 CPU 路径。需安装 Chrome、Node.js 18 或以上版本和 Playwright。只看网页无需这些测试依赖。

在本目录运行以下命令，已有 Playwright 时可跳过安装。

```sh
npm install --no-save --package-lock=false playwright
node test.cjs
```

若本机应当支持 WebGL 2，可运行 `node test.cjs --require-webgl`。此时无法创建 WebGL 2 上下文也会使测试失败。
