-- 2026-11-28 21:01 CST 开单热修：旧系统防超卖触发器在新开奖流程里报错 relation "settings" does not exist
-- （confirm_win 以 search_path='' 插入 orders，触发器函数 check_normal_limit 用的是不带 schema 的 settings；
--  且它按全部历史普单计数，新流程名额由 campaigns.quotas 控制，不再需要它）
alter table public.orders disable trigger check_normal_limit_before_insert;
-- 回滚：alter table public.orders enable trigger check_normal_limit_before_insert;
