# 财史通 · 历史金融与实操进阶教室

> 一款面向零基础学习者的渐进式金融史与个人理财交互教室：用真实历史故事拆解金钱底层逻辑，每课配一个可动手调参的互动实验，通过阶段考核自动解锁下一课并沉淀进 SM-2 间隔重复知识库，支持电脑/手机 PWA 桌面安装、离线阅读与可选多端云同步。

## 核心亮点

- **4 季 · 16 阶段 · 32 节循序渐进微课**：每课拆成「历史故事 + 5 秒文内微自测 → 大白话原理与互动实验 → 现实映射与避坑 → 3 题达标考核」4 步，拒绝填鸭，一次只学透 1～2 个核心概念。
  - **第一季 · 金融史根基（第 1～8 课）**：北宋交子与货币信用、1971 金本位解体、银行部分准备金与货币乘数、复利与 72 法则、1602 荷兰东印度公司与股市诞生、郁金香狂热与南海泡沫、通货膨胀与实际利率、2008 次贷危机与金融杠杆。
  - **第二季 · 实战与防坑（第 9～16 课）**：宽基指数基金（ETF）与定投微笑曲线、股债金现四季资产配置、场外赚钱能力与第一桶金、3 句话极简财报体检、借钱投长线与高倍期权为什么拿不住、分期真实年化（IRR）与币圈分层、美联储利率水龙头、汇率与个人财富防火墙。
  - **第三季 · 实操入门（第 17～24 课）**：货基与纯债基金挑选、场外基金/场内 ETF/股票交易日历、基金说明书 30 秒体检、A/C 类份额与 7 天 1.5% 惩罚费、股债年度再平衡推演、单只股票卖出清单、家庭“四笔钱”久期匹配、4% 安全提取率（吃果子不砍树）。
  - **第四季 · 决策、估值与人性（第 25～32 课）**：买房 vs 租房 15 年账本、保障型与理财型保险分水岭、PE 估值温度计、红利股息复投、卡尼曼行为金融学（损失厌恶/沉没成本）、爆款财经头条去噪、1989 日股失落三十年启示、10 年人生财富毕业沙盘大挑战。
- **32 个专属互动实验室 + 7 款生活实用计算器**：独立「实用工具」板块一键直达买房租房、分期 IRR 照妖镜、家庭四笔钱、复利滚雪球、购买力时光机、基金 A/C 费率、30 年 4% 提取规划。
- **64 张双向关联知识卡 + SM-2 间隔重复复习 + 错题巩固**：支持交互式 SVG 概念关系星图、跨课随机 5 题综合模考、个人笔记与一键导出 Markdown。
- **18 节点千年金融史时间轴（1024–2024）**：串联北宋交子到现代加息周期的千年脉络。
- **电脑 & 手机独立桌面 App（PWA）**：支持一键安装到 Windows / Mac / iPhone / Android 桌面，内置 Service Worker 离线缓存、深浅色护眼模式与键盘快捷键（`1–5` 切板块、`←`/`→` 切步、`/` 搜知识库、`D` 切主题）。

## 快速本地启动（零云配置开箱即用）

前置条件：安装 Node.js 18+（推荐 Node.js 22）。

```bash
# 1. 克隆仓库
git clone https://github.com/chenshiwe/caishitong-academy.git
cd caishitong-academy

# 2. 安装依赖
npm install

# 3. 启动本地服务
npm start
```

打开浏览器访问 `http://localhost:8080` 即可完整浏览全部 32 课、32 个互动实验、7 款计算器与知识图谱。

## 可选：开启 Google 登录与多端云端实时同步

如需在手机和电脑间通过 Firebase Auth + Firestore 自动同步学习进度、笔记、SM-2 复习排期与错题本：

1. 在你的 Google Cloud / Firebase 项目中开启 **Google Sign-In** 并创建命名 **Firestore Enterprise** 数据库；
2. 复制示例配置并填入你自己的项目参数：
   ```bash
   cp firebase-applet-config.example.json firebase-applet-config.json
   cp .firebaserc.example .firebaserc
   ```
3. 发布仓库内置的最小权限安全规则 `firestore.rules`（按个人 UID 严格隔离 4 个平铺集合：`learningProgress`、`lessonResults`、`wrongQuestions`、`conceptCards`）；
4. 打包前端云同步模块与样式后启动：
   ```bash
   npm run build
   npm start
   ```

## 目录结构

```text
.
├── public/
│   ├── index.html          # 主交互应用（第一～三季课程、知识库、图谱、模考、工具箱与 PWA 引导）
│   ├── season4-data.js     # 第四季（第 25～32 课）课程数据、8 个互动实验与四季深读书单
│   ├── styles.css          # 编译后的样式表（支持日间暖纸与夜间护眼深色模式）
│   ├── manifest.json       # PWA 桌面与移动端应用清单（含任务栏右键快捷入口）
│   ├── sw.js               # 离线缓存 Service Worker
│   └── icons/              # 180 / 192 / 512px PNG 应用图标
├── src/
│   ├── firebase-client.js  # 可选 Firebase Auth & Firestore 实时同步客户端源码
│   └── input.css           # Tailwind CSS v4 样式源文件
├── server.js               # Express 静态托管服务（支持 Cloud Run / 本地直启）
├── firestore.rules         # 最小权限 Firestore 安全规则（四集合平铺架构）
├── firebase-blueprint.json # 数据模型 Schema 说明
├── firebase-applet-config.example.json
├── .firebaserc.example
├── package.json
└── LICENSE
```

## 免责声明

本项目所有课程内容、历史案例、估值温度计与财务计算器均仅用于**金融史与基础理财常识科普教育**，不构成任何具体证券、基金或加密资产的投资建议。

## License

[MIT](./LICENSE)
