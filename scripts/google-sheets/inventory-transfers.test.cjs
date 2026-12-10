const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const context=vm.createContext({});
vm.runInContext(fs.readFileSync(require('node:path').join(__dirname,'inventory-transfers.gs'),'utf8'),context);
for(const [color,expected] of [['#b7e1cd',true],['#d9ead3',true],['#00ff00',true],['#008000',true],['#ffffff',false],['#fff2cc',false],['#ff0000',false],['invalid',false]]) {
 test('color '+color,()=>assert.equal(context.isTransferGreen(color),expected));
}
