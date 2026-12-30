import test from 'node:test'
import assert from 'node:assert/strict'
import {downloadReport} from '../src/lib/report.ts'

const id = 'a'.repeat(32)
const filename = 'attachment; filename="microsight-'+id+'-r2.csv"'

test('refuse empty, mislabeled or stale attachments before creating a download',async t=>{
  for (const [type,name,body] of [
    ['text/csv',filename,''],
    ['text/html',filename,'<html>error</html>'],
    ['text/csv',filename.replace('r2','r1'),'old'],
    ['text/csv',filename.replace(id,'b'.repeat(32)),'other'],
  ]) {
    const fetch = t.mock.method(globalThis,'fetch',async()=>new Response(body,{
      headers:{'Content-Type':type,'Content-Disposition':name}
    }))
    await assert.rejects(downloadReport(id,2,'csv',new AbortController().signal),/报告格式或版本不符/)
    assert.equal(fetch.mock.calls[0].arguments[0],'/api/v1/reports/'+id+'?format=csv&expected_revision=2')
    fetch.mock.restore()
  }
})
