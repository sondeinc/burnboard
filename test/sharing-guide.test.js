'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function render(info) {
  const nodes = new Map();
  const maps = ['lan','wan','operator','join'].map(map => ({dataset:{map}}));
  const document = {querySelectorAll: selector => selector === '[data-map]' ? maps : []};
  let current;
  function select(id) {
    if (id === '#joinSpoke [data-map]') return maps[3];
    if (!nodes.has(id)) nodes.set(id, {
      dataset:{},
      replaceChildren() { this.innerHTML = ''; },
      setAttribute(key,value) { this[key] = value; },
      removeAttribute(key) { delete this[key]; },
      classList:{ add: name => { if (name === 'share-current') current = id; } },
      querySelectorAll:()=>[], querySelector:()=>({}),
    });
    return nodes.get(id);
  }
  const window = {};
  const script = fs.readFileSync(path.resolve(__dirname,'../lib/ui/sharing-guide.js'),'utf8');
  new Function('window','document','$','esc',script)(window,document,select,
    value => String(value).replaceAll('<','&lt;').replaceAll('>','&gt;'));
  window.BurnboardGuide.mount(info);
  return {current,maps,select,guide:window.BurnboardGuide,figure:select('#sharingNetwork')};
}

test('sharing distinguishes paired computers, direct LAN spokes and Cloudflare spokes', () => {
  assert.equal(render({enabled:true}).current,'#pairOption');
  assert.equal(render({enabled:true,hub:true}).current,'#lanOption');
  assert.equal(render({enabled:true,hub:true,viaTunnel:true}).current,'#wanOption');
  const {maps:[lan,wan,operator,join],guide} = render({enabled:false,join:true});
  for (const diagram of [lan,wan,operator,join]) {
    assert.ok(diagram.innerHTML.includes('role="img"'));
    for (const name of ['Spoke B','Spoke C','Spoke D']) assert.ok(diagram.innerHTML.includes(name));
  }
  assert.ok(lan.innerHTML.includes('Private hub'));
  assert.ok(!lan.innerHTML.includes('Cloudflare'));
  for (const diagram of [wan,operator,join]) {
    assert.ok(diagram.innerHTML.includes('Cloudflare'));
    assert.ok(diagram.innerHTML.includes('Tunnel'));
  }
  assert.ok(operator.innerHTML.includes('This hub'));
  guide.joinMap(true);
  assert.ok(join.innerHTML.includes('You'));
  assert.ok(join.innerHTML.includes('Private hub'));
  assert.ok(!join.innerHTML.includes('Cloudflare'));
  guide.joinMap(false);
  assert.ok(join.innerHTML.includes('Cloudflare'));
});

test('sharing setup shows the actual hub, its own spoke and the current workstation', () => {
  const info = {enabled:true,hub:true,role:'admin',local:'desk',hubName:'studio',hubEndpoint:'192.168.1.42:44319',
    stations:[
      {name:'studio',route:'host',scanned:1,stale:false},
      {name:'desk',route:'lan',scanned:1,stale:true},
      {name:'retired',revoked:1},
    ]};
  const {guide,figure} = render(info);
  guide.network(info);
  const html = figure.innerHTML;
  assert.ok(!figure.hidden);
  assert.ok(html.includes('<b>Hub</b><strong>studio</strong>'));
  assert.ok(html.includes(info.hubEndpoint));
  assert.ok(html.includes('<b>Spoke</b><strong>studio</strong>'));
  assert.ok(html.includes('On hub machine'));
  assert.ok(html.includes('Fresh') && html.includes('Stale'));
  assert.ok(html.indexOf('This workstation') > html.indexOf('<strong>desk'));
  assert.ok(!html.includes('retired') && !html.includes('Cloudflare'));
  guide.network({...info,local:'studio',hubName:'<unsafe>'});
  assert.ok(!figure.innerHTML.includes('<unsafe>'));
  assert.equal(figure.innerHTML.split('This workstation').length,3);
  guide.network(null);
  assert.ok(figure.hidden && !figure.innerHTML);
});

test('mixed routes keep direct spokes outside the tunnel and hide inaccessible workstations on refresh', () => {
  const info = {enabled:true,hub:true,viaTunnel:true,role:'member',local:'away',hubEndpoint:'board.example.com',
    stations:[{name:'office',route:'lan'},{name:'away',route:'tunnel'},{name:'pending',route:null}]};
  const {guide,figure} = render(info);
  guide.network(info);
  const [lan,wan] = figure.innerHTML.split('Cloudflare Tunnel');
  assert.ok(lan.includes('office') && lan.includes('Route pending'));
  assert.ok(wan.includes('away') && wan.includes(info.hubEndpoint));
  guide.network({...info,stations:[],localRoute:'tunnel'});
  assert.ok(!figure.innerHTML.includes('office'));
  assert.ok(figure.innerHTML.includes('away'));
  guide.network({hub:false});
  assert.ok(figure.hidden && !figure.innerHTML);
});

test('local hub admins open the wizard on the WAN card while LAN stays current', () => {
  const {current,select,guide} = render({enabled:true,hub:true,operator:true});
  assert.equal(current,'#lanOption');
  const button = select('[data-plan="hostSteps"]');
  assert.equal(button.textContent,'Configure Cloudflare Tunnel');
  assert.equal(button['aria-controls'],'cfWizard');
  let opened = false;
  select('#cfOpen').click = () => { opened = true; };
  select('#sharingGuide').onclick({target:{dataset:{plan:'hostSteps'}}});
  assert.ok(opened);
  guide.tunnel({enabled:true,verified:true,hostname:'hub.example.com'});
  assert.equal(select('#wanOption .share-eyebrow span').textContent,'Configured');
  const remote = render({enabled:true,hub:true,role:'admin',operator:false});
  assert.equal(remote.select('[data-plan="hostSteps"]').textContent,'WAN setup instructions');
  assert.ok(remote.select('#hostIntro').textContent.includes('hub computer'));
});

test('WAN actions distinguish the local hub, existing LAN stations and connected stations', () => {
  const data = {enabled:true,hub:true,local:'desk',role:'admin',localRoute:'host',
    stations:[],wanHostname:'board.example.com',hubEndpoint:'192.168.1.2:44319'};
  const {guide,select} = render({...data,operator:true});
  guide.network(data);
  assert.equal(select('#wanJoin').hidden,true);
  assert.equal(select('#wanAction').textContent,'Invite via WAN');
  assert.equal(select('#switchWan').hidden,true);
  assert.equal(select('#inviteWan').hidden,false);
  assert.ok(select('#wanTitle').textContent.includes(data.wanHostname));
  guide.network({...data,localRoute:'lan',role:'member'});
  assert.equal(select('#wanAction').textContent,'Switch to WAN');
  assert.equal(select('#switchWan').hidden,false);
  assert.equal(select('#inviteWan').hidden,true);
  guide.network({...data,localRoute:'tunnel',viaTunnel:true});
  assert.equal(select('#wanAccess').hidden,true);
  guide.network({...data,wanHostname:undefined});
  assert.equal(select('#wanAction').hidden,true);
});

test('WAN join hint names only this workstation’s teams and clears outdated names', () => {
  const data = {enabled:true,hub:true,viaTunnel:true,localRoute:'tunnel',local:'desk',role:'admin',
    stations:[],teams:[{name:'East',stations:['desk']},{name:'Other',stations:['laptop']},{name:'West',stations:['desk']}]};
  const {guide,select} = render(data);
  const names = select('#wanJoinTeams');
  guide.network(data);
  assert.equal(names.textContent,' to East and West');
  guide.network({...data,local:'laptop'});
  assert.equal(names.textContent,' to Other');
  guide.network({...data,teams:[]});
  assert.equal(names.textContent,'');
  guide.network(data);
  guide.network(null);
  assert.equal(names.textContent,'');
});

test('invitation aliases normalize typed names and explain invalid input without truncating it', () => {
  const {select} = render({enabled:true,hub:true,operator:true});
  const window = {};
  const alias = {setSelectionRange() {}, setCustomValidity(message) { this.message = message; }};
  select('#hubForm').elements = {station:alias};
  select('#teamForm').elements = {budget:{}};
  const script = fs.readFileSync(path.resolve(__dirname,'../lib/ui/teams.js'),'utf8');
  new Function('window','document','$','setInterval',script)(window,{addEventListener(){}},select,()=>{});
  window.BurnboardTeams.mount();
  const type = value => {
    alias.value = value;
    alias.selectionStart = value.length;
    alias.oninput({});
    assert.equal(select('#aliasFeedback').textContent,alias.message);
  };
  alias.value = '';
  for (const c of 'Ken WSL - kppc') type(alias.value+c);
  assert.equal(alias.value,'ken-wsl-kppc');
  assert.equal(alias.message,'');
  for (const value of ['TEAM','-office','bad.name','x'.repeat(41)]) {
    type(value);
    assert.ok(alias.message);
  }
  assert.equal(alias.value.length,41);
  type('desk--2');
  assert.equal(alias.value,'desk--2');
  assert.equal(alias.message,'');
});

test('the wizard pairs each setup method with its own token help and manual route steps', async () => {
  const {select,guide} = render({enabled:true,hub:true,operator:true});
  const window = {BurnboardGuide:guide};
  const script = fs.readFileSync(path.resolve(__dirname,'../lib/ui/sharing.js'),'utf8');
  const state = {version:'test',origin:'http://127.0.0.1:44320'};
  const fetch = async () => ({ok:true,json:async () => state});
  new Function('window','$','fetch',script)(window,select,fetch);
  select('#cfWizard').showModal = () => {};
  select('#cfWizard').querySelector = select;
  select('#cfSteps').children = [0,1,2].map(i => select('step'+i));
  select('[data-tip="token"]').dataset = {};
  const method = {value:'publish'}, token = select('#cfSecret');
  select('#cfRoute').elements = {method,token,label:{value:'burnboard'},domain:{value:'example.com'},hostname:{}};
  const settled = () => new Promise(resolve => setImmediate(resolve));
  window.BurnboardSharing.mount({operator:true});
  await settled();
  assert.equal(select('#cfCreateGuide').hidden,false);
  assert.equal(select('#cfManual').hidden,true);
  assert.equal(token['aria-describedby'],'cfPolicies cfHelp');
  token.value = 'temporary';
  method.value = 'attach';
  method.onchange();
  assert.equal(token.value,'');
  assert.equal(select('#cfCreateGuide').hidden,true);
  assert.equal(select('#cfManual').hidden,false);
  assert.equal(select('#cfTunnelToken').hidden,false);
  assert.equal(token['aria-describedby'],'cfTunnelToken cfHelp');
  const refresh = async change => {
    Object.assign(state, change);
    select('#cfOpen').onclick();
    await settled();
    return select('#cfRouteGuide').hidden;
  };
  assert.equal(await refresh({hostname:'bb.example.com',enabled:true,verified:false}),false);
  assert.equal(select('#cfRouteHost').textContent,state.hostname);
  assert.equal(select('#cfRouteOrigin').textContent,state.origin);
  assert.equal(select('#cfRouteAddress').textContent,'127.0.0.1:44320');
  assert.equal(await refresh({verified:true}),true);
  assert.equal(await refresh({verified:false,tunnelId:'automatic'}),true);
});
