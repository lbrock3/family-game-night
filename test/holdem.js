process.env.HOLDEM_ODDS_SIMS = process.env.HOLDEM_ODDS_SIMS || '30';
// Texas Hold 'Em: side pots, heads-up order, minimum raises, short all-ins, and 400 random games where
// the chips must always add up. Run: npm run test:holdem
const H=require('../games/holdem'),assert=require('assert');
const C=(x)=>({r:{A:14,K:13,Q:12,J:11,T:10}[x[0]]||Number(x[0]),s:x[1]});
let g=H.create(['a','b','c'],{chips:1000});g.names={a:'A',b:'B',c:'C'};
g.stacks={a:100,b:1000,c:1000};g.phase='roundEnd'; g.button='c'; H.handle(g,'a',{type:'next'});
g.holes={a:['AS','AD'].map(C),b:['KS','KD'].map(C),c:['2C','7D'].map(C)};g.deck=['3H','9C','JD','4S','8H','QC','5D','TH','6S'].map(C);
const tot=()=>Object.values(g.stacks).reduce((x,y)=>x+y,0)+(g.phase==='betting'?H.potTotal(g):0);
const start=tot();
const act=(p,a)=>{const r=H.handle(g,p,a);assert.ok(r.ok,p+JSON.stringify(a)+r.error);assert.strictEqual(tot(),start)};
act(g.toAct,{type:'raise',to:g.bets[g.toAct]+g.stacks[g.toAct]});
while(g.phase==='betting'){const p=g.toAct; const v=H.view(g,p); if(v.actions.toCall>0) act(p,{type:'call'}); else act(p,{type:'check'});}
console.log(g.results.pots, g.stacks, Object.fromEntries(Object.entries(g.results.shown).map(([k,v])=>[k,v.name])));
assert.deepStrictEqual(g.stacks,{a:300,b:900,c:900});
console.log('✓ side pots: A (aces, 100 all-in) wins 300 main pot; side pot to best of B/C');
// heads-up blinds: button is SB and acts first preflop, BB acts first after flop
let h=H.create(['x','y'],{chips:1000});h.names={};
assert.strictEqual(h.sbPid,h.button);assert.strictEqual(h.toAct,h.button);
H.handle(h,h.toAct,{type:'call'}); assert.strictEqual(h.toAct,h.bbPid,'BB gets the option');
H.handle(h,h.toAct,{type:'check'}); assert.strictEqual(h.street,'flop'); assert.strictEqual(h.toAct,h.bbPid,'BB acts first after the flop');
console.log('✓ heads-up order');
// min raise rules
let m=H.create(['a','b','c','d'],{chips:1000});m.names={};
const p=m.toAct; assert.ok(H.handle(m,p,{type:'raise',to:30}).error,'raise below min'); assert.ok(H.handle(m,p,{type:'raise',to:40}).ok);
const q=m.toAct; assert.ok(H.handle(m,q,{type:'raise',to:50}).error); assert.ok(H.handle(m,q,{type:'raise',to:60}).ok);
console.log('✓ minimum raises');
// short all-in doesn't reopen
let k=H.create(['a','b','c'],{chips:1000});k.names={};
const [u,v,w]=[k.toAct,null,null];
H.handle(k,k.toAct,{type:'raise',to:100}); // first raises to 100
const second=k.toAct; k.stacks[second]=k.bets[second]+ (130-k.bets[second]); // give them exactly enough for 130 all-in
const third=null;
H.handle(k,second,{type:'raise',to:k.bets[second]+k.stacks[second]}); // all-in 130 (raise of 30 < 80)
const nxt=k.toAct; H.handle(k,nxt,{type:'call'});
if(k.toAct===u){ const vv=H.view(k,u).actions; assert.ok(!vv.canRaise,'short all-in does not reopen'); assert.ok(H.handle(k,u,{type:'raise',to:400}).error); console.log('✓ short all-in does not reopen raising'); }
// fuzz
let hands=0;
for(let game=0;game<400;game++){const n=2+game%8;const ids=[...Array(n)].map((_,i)=>'p'+i);const s=H.create(ids,{chips:1000,blindsUp:game%3?5:0,mode:game%5===0?'rebuy':'tournament'});s.names={};
 let steps=0;const startChips=()=>1000*(n+Object.values(s.rebuys).reduce((a,b)=>a+b,0));
 while(!s.finished&&steps<30000){steps++;
  if(s.phase==='roundEnd'){hands++;if(s.opts.mode==='rebuy'&&s.handNo>30)break;H.handle(s,ids[0],{type:'next'});continue}
  const p=s.toAct;assert.ok(p,'no toAct in betting');const a=H.view(s,p).actions;
  let act;const r=Math.random();
  if(r<0.12)act={type:'fold'};else if(r<0.55||!a.canRaise)act=a.canCheck?{type:'check'}:{type:'call'};else{const to=Math.random()<0.25?a.maxTo:a.minTo+Math.floor(Math.random()*(a.maxTo-a.minTo+1));act={type:'raise',to}}
  const res=H.handle(s,p,act);if(!res.ok)throw new Error(JSON.stringify(act)+res.error+JSON.stringify(a));
  const sum=Object.values(s.stacks).reduce((x,y)=>x+y,0)+(s.phase==='betting'?H.potTotal(s):0);
  assert.strictEqual(sum,startChips(),'chips conserved');
  assert.ok(Object.values(s.stacks).every(x=>x>=0&&Number.isInteger(x)));
 }
 if(s.opts.mode==='tournament'){assert.ok(s.finished,'tournament finished '+n);assert.strictEqual(s.winners.length,1);assert.strictEqual(s.stacks[s.winners[0]],1000*n);}
 JSON.stringify(s);
}
console.log('✓ fuzz: 400 games,',hands,'hands, chips always add up, every tournament has one winner');
// leaving mid-hand
let r=H.create(['a','b','c','d'],{chips:1000});r.names={};const tA=r.toAct;H.removePlayer(r,tA);assert.ok(r.toAct&&r.toAct!==tA);H.removePlayer(r,r.order[0]);H.removePlayer(r,r.order[0]);assert.ok(r.finished);console.log('✓ leaving mid-hand');

// ---- win chances shown during a hand ----
{
  delete require.cache[require.resolve('../games/holdem')];
  process.env.HOLDEM_ODDS_SIMS = '3000';
  const HH = require('../games/holdem');
  const g = HH.create(['a', 'b'], {});
  g.names = { a: 'A', b: 'B' };
  g.holes.a = [{ s: 'S', r: 14 }, { s: 'H', r: 14 }];
  g.holes.b = [{ s: 'C', r: 7 }, { s: 'D', r: 2 }];
  const v = HH.view(g, 'a');
  assert.ok(v.odds && v.odds.win >= 80 && v.odds.win <= 90, `AA vs one player preflop ≈ 85%, got ${v.odds && v.odds.win}`);
  assert.strictEqual(v.odds.made, 'Pair of Aces');
  assert.strictEqual(v.odds.opponents, 1);
  assert.strictEqual(HH.view(g, 'nobody').odds, null, 'spectators see no odds');
  g.botIds = ['b'];
  assert.strictEqual(HH.view(g, 'b').odds, null, 'not worked out for bots');
  const off = HH.create(['a', 'b'], { odds: 'off' });
  off.names = { a: 'A', b: 'B' };
  const vo = HH.view(off, 'a');
  assert.ok(vo.odds && vo.odds.win === undefined && vo.odds.made, 'host turned win chances off: still shows your hand name');
  console.log(`✓ Win chances: pocket Aces vs 1 player = ${v.odds.win}%, hidden when the host turns them off`);
}
console.log('\nHold \'Em tests passed.');
