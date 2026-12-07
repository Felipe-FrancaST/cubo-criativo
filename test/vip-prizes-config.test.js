import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { defaultVipPresentSettings, normalizeVipPresentSettings, configuredVipPresentReward, getVipPresentReward, getVipPresentCouponPayload, serializeVipPresentRoll, loadVipPresentSettings } from '../server/vipPresent.js';
import { notifyVipPrize } from '../server/vipPrizeEmail.js';
import { couponAllowsCategory } from '../shared/sellerCouponScope.js';
import { calcCouponDiscount } from '../server/couponGame.js';
const source = p => fs.readFileSync(new URL(`../${p}`, import.meta.url),'utf8');

test('os 20 resultados preservam descontos e prêmio físico existentes por padrão', () => {
  const settings = normalizeVipPresentSettings(defaultVipPresentSettings());
  for (const row of settings) {
    const configured = configuredVipPresentReward(row.roll, settings);
    const old = getVipPresentReward(row.roll);
    assert.equal(configured.kind, old.kind);
    assert.equal(configured.coupon?.discount_value, old.coupon?.discount_value);
    assert.equal(row.validity_days, 45);
  }
});
test('configura qualquer resultado incluindo cupom adicional no 20', () => {
  const settings = defaultVipPresentSettings();
  settings[0] = { roll:1,type:'fixed_min',value:12.50,validity_days:10 };
  settings[19] = { roll:20,type:'percent',value:35,validity_days:90 };
  const config = normalizeVipPresentSettings(settings);
  assert.equal(configuredVipPresentReward(1, config).coupon.discount_value,12.5);
  const max = configuredVipPresentReward(20, config);
  assert.equal(max.kind,'prize'); assert.equal(max.coupon.discount_value,35);
  const before = Date.now();
  const payload = getVipPresentCouponPayload({userId:'winner',cycleKey:'2026-12',reward:max});
  assert.equal(payload.user_id,'winner'); assert.equal(payload.max_uses,1); assert.equal(payload.applies_to,'both');
  assert.deepEqual(payload.product_ids,[]); assert.deepEqual(payload.vip_plan_ids,[]);
  assert.ok(Math.abs(Date.parse(payload.expires_at)-before-90*86400000)<1000);
  for (const category of ['shop','custom','vip']) assert.equal(couponAllowsCategory(payload.applies_to, category),true);
  assert.equal(calcCouponDiscount({subtotal:100,coupon:payload}).discount,35);
  assert.equal(calcCouponDiscount({subtotal:100,coupon:{...payload,expires_at:'2000-01-01'}}).valid,false);
  assert.equal(calcCouponDiscount({subtotal:100,coupon:{...payload,used_count:1}}).valid,false);
});
test('configuração rejeita resultados repetidos, desconto inválido e validade negativa', () => {
  for (const patch of [{roll:2},{type:'invalid'},{type:'percent',value:101},{type:'fixed_min',value:-1},{validity_days:0},{validity_days:1.5}]) {
    const rows=defaultVipPresentSettings(); rows[0]={...rows[0],...patch}; assert.throws(()=>normalizeVipPresentSettings(rows));
  }
  assert.throws(()=>normalizeVipPresentSettings(defaultVipPresentSettings().slice(1)));
});
test('histórico não muda após reconfigurar e mostra solicitação atendida', () => {
  const row={roll_value:1,reward_kind:'coupon',reward_label:'Cupom de 42% de desconto',coupon_code:'VIP-ABC'};
  assert.match(serializeVipPresentRoll(row).reward_message,/42%/);
  assert.equal(serializeVipPresentRoll({roll_value:20,prize_resolved_at:'2026-12-07'}).claim_status,'resolved');
});
test('usa padrão apenas quando não há configuração, não em erro de banco', async () => {
  const sb = result => ({from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>result})})})});
  assert.deepEqual(await loadVipPresentSettings(sb({data:null,error:null})),defaultVipPresentSettings());
  await assert.rejects(()=>loadVipPresentSettings(sb({error:new Error('db')})),/db/);
});
test('email confirma envio persistente e usa chave de idempotência', async () => {
  const env={RESEND_API_KEY:'test',RESEND_FROM:'loja@example.com',ORDER_EMAIL_TO:'admin@example.com'};
  const row={id:'id-20',roll_value:20,claimed_at:'2026-12-07',user_id:'winner',cycle_key:'2026-12'};
  let updated=0, sent=0;
  const sb={from:()=>({update:patch=>{assert.ok(patch.prize_email_sent_at); return {eq:()=>({is:async()=>{updated++;return {error:null}}})}}})};
  const send=async(url,req)=>{sent++; assert.equal(req.headers['Idempotency-Key'],'vip-d20-id-20'); assert.deepEqual(JSON.parse(req.body).to,['admin@example.com']);return {ok:true}};
  await notifyVipPrize(sb,row,{env,send}); assert.equal(updated,1);
  await notifyVipPrize(sb,{...row,prize_email_sent_at:'now'},{env,send}); assert.equal(sent,1);
  await assert.rejects(()=>notifyVipPrize(sb,row,{env,send:async()=>({ok:false,status:503})}),/503/);
  assert.equal(updated,1);
  await assert.rejects(()=>notifyVipPrize(sb,row,{env:{},send}),/Configure/);
  await assert.rejects(()=>notifyVipPrize(sb,{...row,roll_value:19},{env,send}),/inválida/);
});
test('migração restringe RPC e grava rolagem e cupom atomicamente', () => {
  const sql=source('supabase/migrations/20261207_vip_premios.sql');
  assert.match(sql,/pg_advisory_xact_lock/); assert.match(sql,/INSERT INTO public.coupons/); assert.match(sql,/INSERT INTO public.vip_present_rolls/);
  assert.match(sql,/REVOKE ALL ON FUNCTION.*FROM PUBLIC, anon, authenticated/);
  assert.match(sql,/SET applies_to = 'both' WHERE source = 'vip_present_d20'/);
});
test('validação, pagamentos e personalizadas preservam vínculo pessoal do cupom D20', () => {
  for(const file of ['server/api_handlers/coupons.js','server/api_handlers/create-pix-payment.js','server/api_handlers/create-checkout-session.js','server/customMiniatures.js']) assert.match(source(file),/coupon.source === 'vip_present_d20'.*cupom VIP pertence a outra conta/);
  const pix=source('server/api_handlers/create-pix-payment.js');
  assert.match(pix,/calcCouponDiscount\(\{ subtotal: diff, coupon \}\)/);
  assert.match(pix,/transaction_amount: upgradeTotal/);
  const vip=source('src/components/VipAreaModal.jsx');
  assert.equal((vip.match(/coupon_code: renewCoupon.applied/g)||[]).length,2);
  assert.equal((vip.match(/coupon_code: upgradeCoupon.applied/g)||[]).length,2);
});
test('notificação depende de solicitação e não da rolagem, painel tem acesso administrativo',()=>{
  const handler=source('server/api_handlers/vip-present.js');
  assert.match(handler,/\.is\('claimed_at', null\)/); assert.match(handler,/await notifyVipPrize\(sb, claimed\)/);
  const admin=source('server/admin/vipPrizes.js');
  assert.match(admin,/requireAdmin\(req/); assert.match(admin,/ADMIN_LEVEL.MANAGER : ADMIN_LEVEL.OPERATOR/);
  assert.match(admin,/\.not\('claimed_at', 'is', null\)/); assert.match(admin,/prize_resolved_at/);
  assert.match(source('src/pages/admin/vip/AdminVipSection.jsx'),/\['prizes', 'redeem', 'Prêmio'\]/);
  assert.match(source('src/pages/AdminOrdersPage.jsx'),/prizeAlerts > 0/);
});
