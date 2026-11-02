# 界面设计取舍

- Decision: 将 apple-design 的语义变量和排版转换为 page 作用域和 rpx/px。Rationale: 原技能面向网页，需适配原生小程序。Alternative: 更换前端框架会扩大范围。
- Decision: 以实色卡片为主，概要采用轻透层次。Rationale: 长表单和记录优先可读与性能。Alternative: 全屏模糊层增加成本。
- Decision: 原生即时按压反馈，无持续动画。Rationale: 当前没有拖拽或可打断手势。Alternative: 无需引入动画库。
- Decision: 保留全部操作，仅调整展示顺序与分组。Rationale: 用户只要求 UI 美化。
