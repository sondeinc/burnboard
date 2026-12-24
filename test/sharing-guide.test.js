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
      classList:{ add: name => { if (name === 'share-current') current = id; } },
      querySelectorAll:()=>[], querySelector:()=>({}),
    });
    return nodes.get(id);
  }
  const window = {};
  const script = fs.readFileSync(path.resolve(__dirname,'../lib/ui/sharing-guide.js'),'utf8');
  new Function('window','document','$',script)(window,document,select);
  window.BurnboardGuide.mount(info);
  return {current,maps,guide:window.BurnboardGuide};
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
