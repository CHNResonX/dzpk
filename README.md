# CHN 德州扑克

基于 Vue 3、Vite、Three.js 和 Node.js 的多人德州扑克项目，包含 3D 牌桌、实时对局、练习桌、房间语音和管理后台。

## 在线地址

- **测试入口：**[https://chndzpk.ccwu.cc/](https://chndzpk.ccwu.cc/)
- **当前线上主入口：**[https://xczdz.top/](https://xczdz.top/)
- **管理后台：**在线地址后加 `/admin`，例如 [https://xczdz.top/admin](https://xczdz.top/admin)

测试入口和线上主入口目前都指向项目站点；如果测试域名被重定向到主入口，请检查域名 DNS、Web 服务器虚拟主机和反向代理配置。

## 本地运行

需要 Node.js 和 PostgreSQL。安装依赖后，配置本地数据库及环境变量：

```bash
npm install
cp .env.example .env
```

按 `.env.example` 填写数据库、管理员和邮件服务配置，然后启动开发服务：

```bash
npm run dev
```

需要本地启动完整房间服务时，设置 `VITE_USE_LOCAL_API=1`，并按项目环境配置启动 PostgreSQL。默认开发页面由 Vite 提供。

## 常用命令

```bash
npm run dev       # 前端开发服务
npm run build     # 构建前端静态资源
npm start         # 启动 Node.js 服务
npm test          # 执行逻辑与对局自动测试
npm run smoke     # 执行房间冒烟脚本
```

线上手工回归步骤见[冒烟清单](docs/冒烟清单.md)。

## 项目文档

- [游戏功能说明](docs/游戏功能.md)
- [移动端适配记录](docs/移动端适配.md)
- [摊牌展示流程](docs/摊牌展示流程.md)
- [摊牌验收测试规范](docs/摊牌.md)
- [服务端账号与数据库运维](docs/运维-账号与数据库.md)
- [待办事项](docs/代办.md)

## 技术栈

- 客户端：Vue 3、Pinia、Vue Router、Three.js
- 服务端：Node.js、WebSocket、PostgreSQL
- 部署：Docker Compose、Nginx、GitHub Actions
