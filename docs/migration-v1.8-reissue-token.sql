-- v1.8 后台「重新生成查询凭据」
-- 买家丢了 43 位查询凭据时，管理员按正式编号给这一单换一串新凭据。
-- 数据库只存哈希，原凭据无法找回；换新后旧凭据立即失效。
-- 只对 11/28 起经 entries 投递的订单有效；更早的旧订单走手机号查询。

create or replace function public.admin_reissue_token(p_order_id text)
returns text language plpgsql volatile security definer set search_path = '' as $$
declare v_tok text; v_id uuid;
begin
  perform public._assert_admin();
  if p_order_id is null or length(p_order_id) = 0 then raise exception 'invalid_order'; end if;
  select id into v_id from public.entries where order_id = p_order_id for update;
  if v_id is null then raise exception 'no_entry'; end if;
  loop
    v_tok := translate(rtrim(encode(extensions.gen_random_bytes(32), 'base64'), '='), '+/', '-_');
    exit when v_tok ~ '^[A-Za-z0-9_-]{43}$'
          and not exists (select 1 from public.entries where token_hash = public._hash(v_tok));
  end loop;
  update public.entries set token_hash = public._hash(v_tok) where id = v_id;
  return v_tok;
end $$;

revoke all on function public.admin_reissue_token(text) from public, anon;
grant execute on function public.admin_reissue_token(text) to authenticated;
