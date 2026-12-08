import path from "node:path"
import type { JSONSchema7 } from "ai"
import type { MessageV2 } from "@/session/message-v2"

const kinds = ["not_null", "unique", "nonnegative", "foreign_key"] as const
export type SqliteSchemaPlan = { version: number; unsupportedCli?: {file:string; version:number; repeatNoop?:true}; constraints: readonly {table:string;column:string;kind:typeof kinds[number];refTable?:string;refColumn?:string}[] }

export function sqliteModule(command: string) {
  return /^python3? -m unittest ([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)$/.exec(command)?.[1]
}

export function sqliteRequirements(root: string, command: string, parts: MessageV2.ToolPart[], pinned: Record<string,string>) {
  const module = sqliteModule(command)
  if (!module) return
  const test = module.replaceAll(".","/")+".py"
  const docs = new Map<string,string>()
  let caller: string | undefined
  for (const p of parts) {
    if (p.tool!=="read" || p.state.status!=="completed" || typeof p.state.input.filePath!=="string") continue
    const file=path.relative(root,path.resolve(root,p.state.input.filePath))
    const display=p.state.metadata.display
    if (!pinned[file] || display?.sourceHash!==pinned[file] || typeof display.text!=="string" || display.truncated) continue
    if (file===test && /\b(?:import sqlite3|from sqlite3 import)\b/.test(display.text)) caller=display.text
    if (/\.(?:md|txt|rst)$/i.test(file) && /\b(?:schema|table)\b/i.test(display.text) && /\b(?:not null|uniqueness|unique|nonnegative|non-negative|foreign key|references)\b/i.test(display.text)) docs.set(file,display.text)
  }
  if (caller && docs.size) return { module, caller, docs:Object.fromEntries(docs) }
}

export function sqliteEvidence(documents: Record<string,string>) {
  const evidence: {id:number;file:string;line:number;text:string}[] = []
  for (const [file,content] of Object.entries(documents).sort(([a],[b])=>a.localeCompare(b))) {
    for (const [index,line] of content.split(/\r?\n/).entries()) {
      for (const piece of line.split(/(?<=[.!?])\s+(?=\S)/)) {
        const text = piece.trim()
        if (text.length >= 3 && text.length <= 700 && evidence.length < 128)
          evidence.push({id:evidence.length+1,file,line:index+1,text})
      }
    }
  }
  return evidence
}

export function sqlitePlanSchema(references: ReturnType<typeof sqliteEvidence>): JSONSchema7 {
  const id = { type:"string" as const, pattern:"^[A-Za-z_][A-Za-z0-9_]{0,63}$" }
  return {type:"object",required:["version","constraints"],additionalProperties:false,properties:{
    version:{type:"integer",minimum:0,maximum:2147483647},constraints:{type:"array",minItems:1,maxItems:32,items:{
      type:"object",additionalProperties:false,required:["table","column","kind","sourceRef"],properties:{
        table:id,column:id,kind:{type:"string",enum:[...kinds]},sourceRef:{type:"integer",enum:references.map(row=>row.id)},
        refTable:id,refColumn:id,
      }}}
  }}
}

// A sentence may name multiple fields with different constraints. Require
// the numeric property to be attached to this column, including SQL CHECK
// syntax and ordinary singular/plural spellings in the published prose.
function nonnegativeColumn(quote:string, column:string) {
  const last = column.split("_").at(-1)!
  const plural = /[^aeiou]y$/i.test(last) ? column.slice(0,-1)+"ies" : /(?:s|x|z|ch|sh)$/i.test(last) ? column+"es" : column+"s"
  const name = "(?:"+[column,plural].map(word=>word.replaceAll("_","[_ ]")).join("|")+")"
  const bound = new RegExp("\\b"+name+"\\b\\s*>=\\s*0\\b|\\b0\\s*<=\\s*"+name+"\\b","i")
  if (bound.test(quote)) return true
  const attribute = (term:string) => new RegExp("\\b"+term+"\\s+(?:(?:values?|numbers?)\\s+(?:of|for|in)\\s+)?"+name+"\\b|\\b"+name+"\\b\\s+(?:(?:values?|must|shall|may|can|is|are|be|not|never|remain|stay)\\s+){0,5}"+term+"\\b","i")
  if (attribute("non[- ]?negative").test(quote)) return true
  return /\b(?:reject(?:s|ed)?|invalid|forbid(?:den)?|prohibit(?:ed)?|disallow(?:ed)?|cannot|never|no|not)\b/i.test(quote) &&
    attribute("negative").test(quote)
}

export function validatedSqlitePlan(output: string, documents: Record<string,string>): SqliteSchemaPlan | undefined {
  let value
  try {value=JSON.parse(output)} catch {return}
  const docs=Object.values(documents).join("\n")
  if (!Number.isInteger(value?.version) || value.version<0 || value.version>2147483647 ||
      !new RegExp("\\b(?:v(?:ersion)?\\s*|user_version\\s*=\\s*)"+value.version+"\\b","i").test(docs) ||
      !Array.isArray(value.constraints) || value.constraints.length>32) return
  const identifier=(x: unknown) => typeof x==="string" && /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(x) && new RegExp("\\b"+x+"\\b","i").test(docs)
  const evidence={not_null:/not null|non-null|required/i,unique:/uniqu|duplicat/i,nonnegative:/non[- ]?negative|negative|>=\s*0/i,foreign_key:/references|foreign key/i}
  const references = sqliteEvidence(documents)
  const result: SqliteSchemaPlan["constraints"][number][] =[]
  for (const c of value.constraints) {
    if (!c || !identifier(c.table) || !identifier(c.column) || !kinds.includes(c.kind)) continue
    const quote = c.sourceRef === undefined ? c.quote : references.find(row=>row.id===c.sourceRef)?.text
    if (typeof quote!=="string" || quote.length<3 || quote.length>700 || !docs.toLowerCase().includes(quote.toLowerCase()) ||
        !evidence[c.kind as keyof typeof evidence].test(quote)) continue
    if (c.kind==="nonnegative" && !nonnegativeColumn(quote,c.column)) continue
    const row: SqliteSchemaPlan["constraints"][number]={table:c.table,column:c.column,kind:c.kind}
    if (c.kind==="foreign_key") {
      if (!identifier(c.refTable) || !identifier(c.refColumn)) continue
      row.refTable=c.refTable
      row.refColumn=c.refColumn
    }
    if (!result.some(x=>JSON.stringify(x)===JSON.stringify(row))) result.push(row)
  }
  if (result.length) return {version:value.version,constraints:result}
}

export function documentedUnsupportedCli(documents: Record<string,string>, caller: string, target: number) {
  if (target < 1 || target >= 2147483647) return
  for (const text of Object.values(documents)) {
    if (!/\breject(?:s|ed)?\s+unsupported\s+(?:database\s+)?versions?\b/i.test(text) ||
        !/\b(?:nonzero|non-zero|non zero)\b/i.test(text) || !/\b(?:error|diagnostic)\b/i.test(text)) continue
    const match = /\bpython3?\s+([A-Za-z_][A-Za-z0-9_]{0,63})\.py\s+(?:DATABASE|DB_PATH|DBFILE)\b/i.exec(text)
    const versions = [...text.matchAll(/\b(?:v(?:ersion)?\s*|user_version\s*=\s*)(\d+)\b/gi)].map(row => Number(row[1]))
    if (match && new Set(versions).size >= 2 && Math.max(...versions) === target &&
        new RegExp("^\\s*(?:from\\s+"+match[1]+"\\s+import\\b|import\\s+"+match[1]+"\\b)","m").test(caller))
      return {file:match[1]+".py",version:target+1,...(/\b(?:second|repeat(?:ed)?|subsequent)\s+(?:run|invocation)\s+(?:is|must be|should be|remains)\s+(?:a\s+)?no[- ]?op\b|\bidempotent\b/i.test(text) ? {repeatNoop:true as const} : {})}
  }
}

export function publicCliFunctions(caller: string, file: string) {
  const module = /^([A-Za-z_][A-Za-z0-9_]*)\.py$/.exec(file)?.[1]
  if (!module) return []
  const imports = new RegExp("^\\s*from\\s+"+module+"\\s+import\\s+([^#\\n]+)","gm")
  const names = new Set<string>()
  for (const match of caller.matchAll(imports)) {
    for (const entry of match[1].replace(/[()]/g,"").split(",")) {
      const name = /^([A-Za-z_][A-Za-z0-9_]*)(?:\s+as\s+[A-Za-z_][A-Za-z0-9_]*)?$/.exec(entry.trim())?.[1]
      if (name) names.add(name)
    }
  }
  return [...names]
}

export function completedSqliteChecks(output: string, plan: SqliteSchemaPlan) {
  const rows = output.split(/\r?\n/)
  const result: string[] = []
  if (!rows.some(row => new RegExp("^Verified "+plan.constraints.length+" SQLite constraints in [1-8] public snapshot\\(s\\)$").test(row))) return result
  result.push("schema")
  if (plan.unsupportedCli?.repeatNoop && rows.includes("Public Python CLI preserved the target-version "+plan.version+" database on a second run")) {
    result.push("repeat at version "+plan.version)
    for (const version of [plan.version+1,plan.version+2]) {
      if (rows.includes("Public Python CLI rejected database version "+version+" with a diagnostic and preserved its contents")) result.push("rejection at version "+version)
    }
  }
  return result
}

export function publicVersionCases(plan: SqliteSchemaPlan | null | undefined) {
  if (!plan?.unsupportedCli?.repeatNoop) return
  return [
    {user_version:plan.version,expected:"Successful no-op. Keep the existing data."},
    ...[plan.version+1,plan.version+2].filter(version => version<=2147483647).map(version => ({
      user_version:version,expected:"Reject an unsupported version. Exit with an error and preserve data.",
    })),
  ]
}


const integerComparisons = ["==", "!=", "<", "<=", ">", ">="] as const
type IntComparison = typeof integerComparisons[number]
type VersionDecision = {line:number;variable:string;operator:IntComparison;threshold:number;prefix:string;suffix:string}

export function tracedVersionDecision(source:string, trace:ReadonlySet<number> | undefined, diagnostic:string|undefined, plan?:SqliteSchemaPlan|null):VersionDecision | undefined {
  if (!trace || !plan?.unsupportedCli?.repeatNoop ||
      !/Expected rejection of database version \d+, CLI status was 0/.test(diagnostic ?? "")) return
  const lines=source.split(/\r?\n/)
  for (const line of trace) {
    const guard=/^(\s*if\s+([A-Za-z_]\w*)\s*)(==|!=|<=|>=|<|>)(\s*(\d+)\s*:\s*(?:#.*)?)$/.exec(lines[line-1]??"")
    if (!guard || !trace.has(line+1) || !/^\s+return\s*(?:#.*)?$/.test(lines[line]??"")) continue
    const assignment=new RegExp("^\\s*"+guard[2]+"\\s*=(?!=)(.*)$")
    for (let i=line-2;i>=0;i--) {
      if (/^\s*(?:async\s+)?def\s/.test(lines[i])) break
      const earlier=assignment.exec(lines[i])
      if (!earlier) continue
      if (/\bexecute\(\s*["']PRAGMA\s+(?:main\.)?user_version\s*;?["']\s*\)\.fetchone\(\)\s*\[\s*0\s*\]/i.test(earlier[1]) &&
          Number.isSafeInteger(Number(guard[5])))
        return {line,variable:guard[2],operator:guard[3] as IntComparison,threshold:Number(guard[5]),prefix:guard[1],suffix:guard[4]}
      break
    }
  }
}

function sourceWithOperator(source:string, decision:VersionDecision, op:IntComparison) {
  const separator=source.includes("\r\n")?"\r\n":"\n"
  const lines=source.split(separator)
  if (lines[decision.line-1]!==decision.prefix+decision.operator+decision.suffix) return
  lines[decision.line-1]=decision.prefix+op+decision.suffix
  return lines.join(separator)
}

export function versionDecisionGroups(source:string, decision:VersionDecision, seen:ReadonlySet<string>):IntComparison[][] {
  const remaining=integerComparisons.filter(op=>{
    const next=op!==decision.operator && sourceWithOperator(source,decision,op)
    return next && !seen.has(next)
  })
  if (!remaining.length) return []
  const count=Math.min(remaining.length,3)
  const groups:IntComparison[][]=[]
  const add=(selected:IntComparison[])=>{
    if (selected.length===count) {groups.push(selected);return}
    for (const op of remaining) if (!selected.includes(op)) add([...selected,op])
  }
  add([])
  return groups
}

export function versionDecisionSchema(groups:IntComparison[][]):JSONSchema7 {
  return {type:"object",required:["operators"],additionalProperties:false,properties:{operators:{type:"array",enum:groups}}}
}

export function versionDecisionExamples(decision:VersionDecision, plan:SqliteSchemaPlan) {
  const matches=(n:number,op:IntComparison)=>({"==":n===decision.threshold,"!=":n!==decision.threshold,
    "<":n<decision.threshold,"<=":n<=decision.threshold,">":n>decision.threshold,">=":n>=decision.threshold}[op])
  return {sourceLine:decision.line,testedValue:decision.variable,threshold:decision.threshold,current:decision.operator,body:"return",
    cases:publicVersionCases(plan)?.map(row=>({...row,branches:Object.fromEntries(integerComparisons.map(op=>[op,matches(row.user_version,op)?"return":"continue past this guard"]))})),
    instruction:"Choose up to three distinct replacement comparison operators for this executed guard. Select the operator that returns normally for the documented no-op and lets unsupported versions reach the following rejection. The original migration must continue for older supported versions. The host tests each choice; no other statement changes."}
}

export function proposedVersionDecisions(response:string,source:string,decision:VersionDecision,groups:IntComparison[][]) {
  let value
  try{value=JSON.parse(response)}catch{return []}
  const group=groups.find(group=>Array.isArray(value?.operators) && value.operators.length===group.length &&
    group.every((op,index)=>op===value.operators[index]))
  if (!group) return []
  return group.map(op=>sourceWithOperator(source,decision,op)).filter((next):next is string=>!!next)
}
