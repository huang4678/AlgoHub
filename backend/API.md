# AlgoHub本地服务

基础地址为 `http://127.0.0.1:18761/api`。写请求使用JSON。登录返回accessToken，后续需授权的请求带上 `Authorization: Bearer <accessToken>`。令牌有效期12小时，服务重启后重新登录。

| 方法与相对地址 | 用途 |
|---|---|
| POST /auth/register、/auth/login | 提交handle和password，注册默认普通队员 |
| GET /auth/me、POST /auth/logout | 查询及注销当前会话 |
| GET /directory、/contests | 查询账号目录和赛事 |
| POST /contests/create、/contests/settings、/contests/publish | 创建、配置和发布赛事，前端提交ManagedContest，版本号递增1 |
| POST /contests/signup | 将新队伍放在teams首位，校验队长、人数、时间、成员、重复报名和版本 |
| POST /contests/review | 管理员或教练修改目标队伍status为approved或rejected，写入通知 |
| GET /results/{cid} | 查询比赛排名，按通过题数降序、罚时升序 |
| POST /results/{cid} | 教练或管理员确认成绩，示例为 `{"tid":"squad0","solved":3,"penalty":90,"award":"一等奖","overwrite":true}`，覆盖已有成绩需显式授权 |
| GET /training、POST /training | 查询个人记录，教练或管理员登记考核，如 `{"task":1,"uid":"u1","solved":6}` |
| GET /messages | 当前用户的报名和成绩通知 |
| GET /admin/stats、/admin/export | 教练或管理员查看报名、训练和操作记录，导出报名统计CSV |

完整赛事结构见frontend/src/api/mock/repositories/contests.ts。数据库赛事编号从c-hub0至c-hub4。因接口面向本机样例，返回的赛事数据包含队伍成员编号和管理信息，服务仅监听回环地址。
