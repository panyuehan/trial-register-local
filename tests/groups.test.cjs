const test=require('node:test'),assert=require('assert/strict'),{groupsFor}=require('../ui/project-groups.cjs');
test('项目按完整编号聚合；不同周期不增加人数，门诊不作为患者标识',()=>{
 const records=[[' TST-001 ','甲','001'],['tst-001','甲','门诊'],['TST-001','乙','门诊'],['TST-001-202','甲','001'],['','丙','']].map(([project,patient,hospital])=>({project,patient,hospital}));
 const gs=groupsFor(records,records);assert.deepEqual(gs.map(g=>[g.items.length,g.count]),[[3,2],[1,1],[1,1]]);assert.equal(gs.filter(g=>g.key).length,2);
});
test('同名不同住院号、无法确认身份与筛选范围分别处理',()=>{
 const records=['001','002','','门诊'].map(hospital=>({project:'P',patient:'甲',hospital}));records.push({project:'P'});const g=groupsFor(records,records)[0];assert.equal(g.count,1);assert.equal(g.unknown,1);assert.equal(g.patients[0].items.length,4);assert.equal(g.patients[0].hospitalCount,2);assert.equal(groupsFor(records.slice(2,3))[0].unknown,0);
});
