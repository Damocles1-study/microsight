# 微鉴 · MicroSight

**[在线对照五组 PCB 样本](https://damocles1-study.github.io/microsight/)** · [下载离线回放包](https://github.com/Damocles1-study/microsight/releases/download/v1.0.0-demo/microsight-demo.zip) · [启动本机工作台](#启动本机工作台)

微鉴把模板图和待测图放在一起，圈出亮度变化，让人逐个核对、记录意见。先打开一组故意错位的合成 PCB 图，看看走线旁为什么密密麻麻多了这么多框。

[![待测图向右移 7 像素、向上移 5 像素，两种方法分别给出 45 和 2 个候选框](docs/screenshots/shift.png)](https://damocles1-study.github.io/microsight/#shift)

同一对图直接相减，45 个框全部误报，真正的两处变化都没匹配上。先把模板平移到正确位置，这张图上的两处变化就都找到了。

[平移](https://damocles1-study.github.io/microsight/#shift) · [旋转](https://damocles1-study.github.io/microsight/#rotation) · [弱变化](https://damocles1-study.github.io/microsight/#faint) · [反光](https://damocles1-study.github.io/microsight/#glare) · [对齐](https://damocles1-study.github.io/microsight/#aligned)

在线版和离线包回放本机 OpenCV 的实算结果，可以切图层、看标注、导出复核意见。处理自己的 PNG、保存历史和批量复判需要运行下面的本机工作台。页面和截图均使用程序合成样本。

## 在工作台里看一遍原判

![本机工作台，批次里的一对合成图及两处亮暗变化](docs/screenshots/studio.png)

不选文件，点击「运行合成示例」。选中一个候选框，可以看它的位置、面积和平均灰度差。切换到差分或掩膜，检查相邻的变化有没有连成一片。

一次检查只留下一个结论，很难回看当时为什么这么判。工作台保留原图、参数和算法原判。复核意见按版本追加，批次只统计各条的最新意见。可把 2–12 条检测记录组成一批，按条查看，再导出 JSON 或 CSV。图中意见由回归测试写入演示数据库。

![差异显影页通过滑动分割线检查亮区](docs/screenshots/compare.png)

在「差异显影」里拖动分割线，让模板和待测图对着同一处走线。橙框中的区域变亮了，原因仍要结合材料和成像条件判断。

工作台用 **A1 直接差分**，输入须同尺寸、提前对齐。灰度差超过 35 后做 3 × 3 开运算和闭运算，保留至少 12 px² 的连通域。`OK` 表示当前参数没有检出变化，`NG` 表示发现疑点，`REVIEW` 表示需要复核。分数是灰度差，不能当作缺陷概率。

## 对照实验

**如果输入轻微错位，先配准会怎样？** 离线实验 A2 加入相位相关和质量检查。只补偿整像素平移，按有效重叠区检测。旋转样本会暴露这个方法的边界。这一步暂未接入工作台的实际检测。

| 同一组 96 对合成测试图 | 定位命中 | 误报框 | 漏检 | 需复核的图对 |
| --- | ---: | ---: | ---: | ---: |
| 直接差分 | 36 | 1,365 | 36 | 9 |
| 平移配准与质量检查 | 40 | 20 | 32 | 25 |

测试组有 4 个模板种子、4 类内容和 6 种成像条件，共 72 个标注目标。按交并比 IoU ≥ 0.50 一对一匹配。转交复核时，没匹配到的标注仍计漏检。**误报按框计，复核按图对计**。16 对旋转样本全被拒判，不能把减少的框数直接当成检测能力的提升。

[![同一处微弱亮度变化，阈值 35 未检出，阈值 17 检出](docs/screenshots/faint.png)](https://damocles1-study.github.io/microsight/#faint)

这处灰度只降了 18，门槛调到 17 就找到了。放到完整的 48 对开发图里，直接差分的总命中反而从 18 降到 12，需复核的图对从 4 增到 20。整幅亮度变化也会越过低门槛。

[分组 CSV](demo/scores.csv) · [样本设计和固定参数](experiments/configs/A2.json) · [配准实现](backend/app/vision/registration.py) · [算法与限制](docs/MODEL_CARD.md)

## 只能复核两个焊点，补拍会选得更准吗？

另一个小实验[第二束光](https://damocles1-study.github.io/microsight/second-light/#board-02)把复核名额固定下来。看第 02 块，03 与 04 在正光里都得 87 分。换侧光，两处暗纹就分开了。

[![第二束光在第 02 块找回了 04 号焊点，右侧对照三种选点策略](docs/screenshots/second-light.png)](https://damocles1-study.github.io/microsight/second-light/#board-02)

点开[第 07 块](https://damocles1-study.github.io/microsight/second-light/#board-07)，侧光反而让 01 号漏检。32 块合成板中，平局才补拍的做法救回 10 块，又在 2 块上新增漏检。

这里用 CPU 从合成灰度图计算分数，支持 WebGL 2 的浏览器还可逐点复算。这个小实验与 A1、A2 的配准对照分开运行，原离线回放包不含此页。[看成本假设与复验方法](second-light/README.md)

## 放大一个孔，再看一次测量

![几何实验室的六孔阵列，比较圆拟合和椭圆拟合](docs/screenshots/lab.png)

实验室逐格提取轮廓。选中第六个孔，对照圆和椭圆的拟合残差，再看等效直径误差。遇到触边、多轮廓或拟合不可信的孔，会保留拒测原因。

![边缘放大视图里的像素中心和取样轮廓](docs/screenshots/edge.png)

把边缘放大，可以看到轮廓点落在像素中心。合成阵列里，直接按离散轮廓算出的直径会有偏差。这里没有物理标定，所有长度均以 px 计。

## 启动本机工作台

已在 Apple Silicon Mac、Python 3.12、Node.js 24 和 npm 10 上验证运行。前端为 React、TypeScript、Vite，后端使用 FastAPI、OpenCV、NumPy 和 SQLite。首次安装依赖需要联网，后续本机处理无需云服务或模型权重。

```sh
git clone https://github.com/Damocles1-study/microsight.git
cd microsight
scripts/doctor.sh
scripts/bootstrap.sh
scripts/start.sh
```

浏览器访问 [127.0.0.1:8131](http://127.0.0.1:8131/)。按 Ctrl+C 停止。若端口已占用，可用 `PORT=8132 scripts/start.sh`。已安装的 Python 路径不同，可用 `PYTHON=/path/to/python3.12 scripts/bootstrap.sh`。

- **文件要求**　单帧、无透明或方向变换的 8 位灰度或 RGB PNG。单图最多 20 MB、2,400 万像素，最长边 16,384 px。
- **本地保存**　服务只监听回环地址。原图、检测归档、数据库和复核历史保存在 `data/` 下。备份时先停止服务，再完整保留该目录。公开分享前检查自己导出的图片和报告。
- **磁盘保护**　安装与写入会检查剩余空间，保留 25 GB 并为新检测另留写入余量。A1 归档上限 500 MB。遇到 507 时先用 `scripts/doctor.sh` 检查。空间不足时可用离线包查看公开样本。

### 复算与回归

装好依赖后，在仓库根目录运行。`build_replay` 对开发与测试组逐一造样、预测，排除耗时后比对样本和结果摘要，再核对网页用的图像与 CSV。`benchmark_a2` 将完整记录写入 `data/outputs/a2/` 的新目录。`benchmark_a4` 在终端输出阵列测量结果。

```sh
.venv/bin/python -m scripts.build_replay
.venv/bin/python -m scripts.benchmark_a2 --split test
.venv/bin/python -m scripts.benchmark_a4
```

运行 `scripts/smoke.sh` 还需要本机安装 Google Chrome。测试在临时副本中执行后端与前端测试、类型检查、构建、七种浏览器视口、复判、下载及服务重启。默认不保留试验数据库。若要保留运行截图，用 `SMOKE_KEEP_SHOTS=1 scripts/smoke.sh`。

全部结果限于合成样例。尚未验证相机、真实板材、生产节拍或工业缺陷分类。
