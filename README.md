# Ai-Document

自托管的在线文档站点。底层使用 Wiki.js，访客只能阅读，管理员登录后可以在线编辑、上传图片并查看历史版本。

## 部署结构

- `Wiki.js`：文档展示、在线编辑、搜索和版本历史
- `PostgreSQL`：持久化页面、用户、权限和资源数据
- `Caddy`：在容器内部提供压缩、安全响应头和反向代理
- `GHCR`：GitHub Actions 自动构建并发布应用镜像
- `bootstrap`：仅在全新数据库中创建管理员并导入初始文档

数据库和运行数据使用 Docker Volume 保存。拉取新镜像不会覆盖后台在线编辑的内容。

## 首次部署

服务器需要安装 Git、Docker Engine 和 Docker Compose v2。

```bash
git clone https://github.com/JSXiaoJun/Ai-Document.git
cd Ai-Document
cp .env.example .env
nano .env
```

至少修改以下配置：

```dotenv
SITE_URL=http://服务器IP:18321
HTTP_BIND=0.0.0.0
HTTP_PORT=18321
POSTGRES_PASSWORD=使用随机生成的数据库密码
WIKI_ADMIN_EMAIL=你的管理员邮箱
WIKI_ADMIN_PASSWORD=使用随机生成的管理员密码
```

可以使用以下命令生成不含特殊符号的随机密码：

```bash
openssl rand -hex 24
```

等待仓库的 `Build and publish image` 工作流完成后启动服务：

```bash
docker compose pull
docker compose up -d
docker compose ps
```

默认访问 `http://服务器IP:18321/`。管理员通过 `/login` 登录；未登录访客只有页面和资源读取权限，不能注册或编辑。

默认使用 Markdown 在线编辑器。如需更接近飞书的所见即所得体验，可登录后进入 `Administration -> Editors` 启用 Visual Editor，再在页面操作菜单中转换编辑器；访客权限不会因此改变。

端口可以在 `.env` 的 `HTTP_PORT` 中修改。若服务器已有 Nginx、Traefik、宝塔或其他 HTTPS 入口，建议设置 `HTTP_BIND=127.0.0.1`，将域名反向代理到 `http://127.0.0.1:18321`，并把 `SITE_URL` 改为最终的 `https://文档域名`。这样不会占用宿主机的 `80/443`，TLS 证书也继续由现有入口管理。

Nginx 反代示例：

```nginx
location / {
    proxy_pass http://127.0.0.1:18321;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

## 初始内容

全新数据库第一次启动时，`bootstrap/bootstrap.mjs` 会自动完成以下操作：

1. 创建 `.env` 中指定的管理员账号。
2. 保持 Wiki.js 默认的访客只读权限和关闭自助注册。
3. 上传 `bootstrap/content/图片和附件` 中的资源。
4. 将现有文档导入为 `/home` 和 `/video-api` 页面。

初始化完成后，后续启动会直接跳过 bootstrap，不会覆盖后台修改。如果数据库已经初始化但需要手动重新导入种子内容，可临时执行：

```bash
BOOTSTRAP_IMPORT=true docker compose run --rm bootstrap
```

该命令只创建不存在的页面和资源，不覆盖同路径的已有页面。

## 更新

每次推送到 `main` 后，GitHub Actions 会构建：

```text
ghcr.io/jsxiaojun/ai-document:latest
```

服务器执行：

```bash
./scripts/update.sh
```

也可以手动运行：

```bash
docker compose pull
docker compose up -d --remove-orphans
```

如果 GHCR Package 被设为私有，需要先用具有 `read:packages` 权限的 GitHub Token 登录：

```bash
echo 'YOUR_GITHUB_TOKEN' | docker login ghcr.io -u JSXiaoJun --password-stdin
```

建议在 GitHub 仓库的 Packages 设置中将该镜像改为 Public，这样服务器更新时不需要保存 GitHub Token。

## 备份

```bash
./scripts/backup.sh
```

备份文件保存在 `backups/日期时间/`。PostgreSQL 数据库是最关键的备份，其中包含页面、账号、权限、历史版本和已上传资源。恢复前应停止 `wiki` 和 `caddy`，并在同版本 PostgreSQL 中导入 `database.sql.gz`。

## 常用命令

```bash
docker compose ps
docker compose logs -f wiki
docker compose logs -f bootstrap
docker compose restart wiki
docker compose down
```

不要使用 `docker compose down -v`，该命令会删除数据库和运行数据卷。
