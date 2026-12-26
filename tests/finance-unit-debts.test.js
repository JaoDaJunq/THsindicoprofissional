const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync('finance-delinquency.js','utf8');

function harness(rows) {
  let submitted, modalText = '', notice = '', updateFilter = {}, updateData = null;
  const records = rows || [];
  const form = { children:[], querySelector(selector) {
    if (selector === '#delinquency-debts') return list;
    if (selector === '#add-delinquency-debt') return add;
    if (selector === '[name="unitId"]') return select;
    if (selector === '[name="unitRef"]') return unit;
    if (selector === 'button[type="submit"]') return button;
    return null;
  }};
  const list = {children:[], appendChild(row){this.children.push(row)}};
  const add = {}, select = {value:''}, unit = {value:'Apto 302'}, button = {};
  const inputs = {unitId:'',unitRef:'Apto 302',resident:'Ana',notes:'Teste'};
  const client = {auth:{getSession:async()=>({data:{session:{user:{id:'user'}}}})},from(table) {
    let filter = {};
    const chain = {
      select(){return chain},eq(k,v){filter[k]=v;return chain},in(){return chain},is(){return chain},order(){return chain},
      insert(payload){submitted = payload; return Promise.resolve({error:null})},
      update(payload){updateData=payload; return chain},
      single(){return Promise.resolve({data:records.find(x=>x.id===filter.id),error:null})},
      then(resolve){updateFilter=filter; let data = table === 'units' ? [] : table === 'finance_categories' ? [{id:'cat',name:'Inadimplência'}] : records.filter(x=>Object.entries(filter).every(([k,v])=>x[k]===v)); resolve({data,error:null})}
    }; return chain;
  }};
  const ctx = {console, Intl, Date, Number, String, Map, Set, Math, Promise, Boolean, JSON,
    window:{supabase:{createClient:()=>client},CondoAccess:{can:()=>true}},
    document:{head:{appendChild(){}},createElement(tag){return tag==='style'?{}:{style:{},querySelector(q){if(q==='[data-remove]')return {}; return {value:''}}}}},
    shell:()=>'', esc:v=>String(v??''), flash:s=>{notice=s},modal:s=>{modalText=s},closeModal(){},
    confirm:()=>true, condo:()=>null, $:s=>s==='#finance-delinquency-form'?form:s==='#delinquency-payment-form'?form:null,
    FormData:class { get(k){return inputs[k]} }
  };
  vm.runInNewContext(source,ctx);
  return {ctx,form,list,inputs,get submitted(){return submitted},get notice(){return notice},get updateFilter(){return updateFilter},get updateData(){return updateData}, get modalText(){return modalText}};
}

test('multiple debts are inserted together as independent transactions',async()=>{
  const h=harness(); await h.ctx.window.openFinanceDelinquencyModal('condo','2026-12');
  h.list.children = [
    {querySelector:s=>({value:s.includes('competence')?'2026-10':s.includes('amount')?'125,50':'2026-10-10'})},
    {querySelector:s=>({value:s.includes('competence')?'2026-11':s.includes('amount')?'90,00':'2026-11-10'})}
  ];
  await h.form.onsubmit({preventDefault(){}});
  assert.equal(h.submitted.length,2);
  assert.deepEqual(Array.from(h.submitted, x=>[x.competence_month,x.expected_amount_cents,x.counterparty,x.is_delinquency]),[['2026-10-01',12550,'Ana',true],['2026-11-01',9000,'Ana',true]]);
});

test('a cancellation is scoped to one unpaid delinquency and retains the row',async()=>{
  const h=harness([{id:'a',condominium_id:'condo',is_delinquency:true,status:'pending',paid_amount_cents:0}]);
  await h.ctx.window.cancelDelinquencyDebt('a','condo','2026-12');
  assert.equal(h.updateData.status,'cancelled');
  assert.deepEqual({...h.updateFilter},{id:'a',condominium_id:'condo',is_delinquency:true,status:'pending',paid_amount_cents:0});
});

test('cancellation cannot match a debt with any payment',async()=>{
  const h=harness([{id:'a',condominium_id:'condo',is_delinquency:true,status:'partial',paid_amount_cents:5000}]);
  await h.ctx.window.cancelDelinquencyDebt('a','condo','2026-12');
  assert.match(h.notice,/mudou ou tem pagamento/);
});

test('a payment changes only the selected debt and checks the original balance',async()=>{
  const h=harness([{id:'a',condominium_id:'condo',is_delinquency:true,status:'pending',paid_amount_cents:0,expected_amount_cents:10000,description:'Apto 302',competence_month:'2026-10-01'}]);
  await h.ctx.window.openDelinquencyPaymentModal('a','condo','2026-12');
  h.inputs.amount='40,00'; h.inputs.date='2026-12-26';
  await h.form.onsubmit({preventDefault(){}});
  assert.equal(h.updateData.paid_amount_cents,4000);
  assert.equal(h.updateData.status,'partial');
  assert.equal(h.updateFilter.id,'a');
  assert.equal(h.updateFilter.paid_amount_cents,0);
  assert.equal(h.updateFilter.expected_amount_cents,10000);
});

test('payment exceeding the balance is rejected without a database update',async()=>{
  const h=harness([{id:'a',condominium_id:'condo',is_delinquency:true,status:'partial',paid_amount_cents:5000,expected_amount_cents:10000,description:'Apto 302',competence_month:'2026-10-01'}]);
  await h.ctx.window.openDelinquencyPaymentModal('a','condo','2026-12');
  h.inputs.amount='60,00'; h.inputs.date='2026-12-26';
  await h.form.onsubmit({preventDefault(){}});
  assert.equal(h.updateData,null);
  assert.match(h.notice,/não ultrapasse o saldo/);
});
