import test from 'node:test';
import assert from 'node:assert/strict';
import { packShipment, getShippingQuote, requireSelectedShipping } from '../server/shipping.js';
import { DEFAULT_SCALE_RULES, action12PackageKey, isLinkedMiniature75 } from '../server/shippingScaleRules.js';

const mini = (scale, qty = 1) => ({ name: 'Guerreiro', category: 'Miniaturas RPG', scale, qty });
const action = { name: 'Figure', category: 'Action figures', scale: '12 cm', qty: 1 };
const measure = ({length,width,height,weight}) => [length,width,height,weight];

test('75 mm reconhece variantes de escrita e usa caixa da figure 12 cm mesmo em configurações antigas', () => {
  for (const scale of ['75 mm', '75mm', '75 MM', '75,0 mm']) {
    const result = packShipment({type:'shop',items:[mini(scale)],settings:{scale_rules:DEFAULT_SCALE_RULES}});
    assert.deepEqual(measure(result.parcels[0]), [20,20,20,1]);
    assert.equal(result.parcels[0].category, 'miniaturas-75 mm');
    assert.equal(result.feeCategory, 'mini');
  }
  assert.ok(isLinkedMiniature75({kind:'miniature',scale:'75mm'}));
});

test('75 mm acompanha alterações de medidas e troca de caixa da figure 12 cm', () => {
  const box = {length:25,width:23,height:21,weight:1.4};
  const settings = {packages:{custom_12:box},scale_rules:DEFAULT_SCALE_RULES.map(r=>r.id==='action_12cm'?{...r,package_key:'custom_12'}:r)};
  assert.equal(action12PackageKey(settings.scale_rules),'custom_12');
  const result = packShipment({type:'shop',items:[mini('75 mm',2),action],settings});
  assert.equal(result.parcels.length,3);
  assert.ok(result.parcels.every(p=>JSON.stringify(measure(p))===JSON.stringify(measure(box))));
  assert.equal(result.feeCategory,'other');
});

test('miniaturas de 32 mm e chaveiros não são agrupados com 75 mm', () => {
  const result = packShipment({type:'shop',items:[mini('75mm',2),mini('32mm',2),{name:'Chaveiro',category:'Chaveiro',qty:1}]});
  assert.deepEqual(result.parcels.map(measure),[[20,20,20,1],[20,20,20,1],[13,11,10,.3],[24,16,4,.3]]);
  assert.equal(result.feeCategory,'mini');
  assert.equal(result.keychainsOnly,false);
});

test('vínculo 75 mm prevalece sobre uma regra antiga cadastrada para essa escala', () => {
  const rules = [...DEFAULT_SCALE_RULES,{id:'miniature_75mm',kind:'miniature',scale:'75 mm',small_package_key:'miniature_small',large_package_key:'miniature_large',small_limit:2,large_limit:10}];
  const result = packShipment({type:'shop',items:[mini('75 mm',2)],settings:{scale_rules:rules}});
  assert.deepEqual(result.parcels.map(measure),[[20,20,20,1],[20,20,20,1]]);
});

test('cotação e confirmação do pagamento usam a mesma embalagem e taxa por pedido', async () => {
  const oldFetch = globalThis.fetch, oldToken = process.env.SUPERFRETE_TOKEN, oldAgent = process.env.SUPERFRETE_USER_AGENT;
  const requests=[];
  process.env.SUPERFRETE_TOKEN='test'; process.env.SUPERFRETE_USER_AGENT='test';
  globalThis.fetch=async (_url,options)=>{requests.push(JSON.parse(options.body));return {ok:true,json:async()=>[{id:1,name:'PAC',price:20,delivery_time:5}]}};
  const sb={from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:{origin_zip:'47803604',services:'1,2,17',mini_fee_cents:500,other_fee_cents:1000,enabled:true,scale_rules:DEFAULT_SCALE_RULES}})})})})};
  try {
    const items=[mini('75 mm',2)];
    const quote=await getShippingQuote(sb,{destinationZip:'01001000',type:'shop',items});
    assert.equal(quote.options[0].price_cents,4500);
    const result=await requireSelectedShipping(sb,{profile:{zip:'01001000'},serviceId:'1',expectedShippingCents:4500,type:'shop',items});
    assert.equal(result.total_cents,4500);
    assert.equal(requests.length,2);
    for(const r of requests) assert.deepEqual(r.package,{height:20,width:20,length:20,weight:1});
  } finally {
    globalThis.fetch=oldFetch;
    if(oldToken===undefined) delete process.env.SUPERFRETE_TOKEN; else process.env.SUPERFRETE_TOKEN=oldToken;
    if(oldAgent===undefined) delete process.env.SUPERFRETE_USER_AGENT; else process.env.SUPERFRETE_USER_AGENT=oldAgent;
  }
});
