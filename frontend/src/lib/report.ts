export type Format = 'json'|'csv'

export async function downloadReport(id:string, revision:number, format:Format, signal:AbortSignal) {
  const query = new URLSearchParams({format,expected_revision:String(revision)})
  const response = await fetch('/api/v1/reports/'+id+'?'+query,{signal})
  if (!response.ok) throw Error((await response.json()).message || '无法导出报告')
  const filename = 'microsight-'+id+'-r'+revision+'.'+format
  const mime = format==='json'?'application/json':'text/csv'
  const file = await response.blob()
  if (response.status!==200 || file.type.split(';')[0]!==mime || !file.size ||
      response.headers.get('Content-Disposition')!=='attachment; filename="'+filename+'"')
    throw Error('报告格式或版本不符，已停止下载')
  signal.throwIfAborted()
  const link = document.createElement('a')
  link.href=URL.createObjectURL(file)
  link.download=filename
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),30000)
}
