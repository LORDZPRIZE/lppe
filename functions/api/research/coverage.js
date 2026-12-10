export async function onRequestGet({env}) {
  const headers = {"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"};
  if (!env.RESEARCH_DB) return new Response(JSON.stringify({status:"unconfigured",message:"Research storage is not bound."}),{status:503,headers});
  try {
    const {results} = await env.RESEARCH_DB.prepare("SELECT sport, contests, field_entries, scored_entries FROM research_coverage ORDER BY sport").all();
    return new Response(JSON.stringify({status:"ok",kind:"historical-descriptive",sports:results}),{headers});
  } catch {
    return new Response(JSON.stringify({status:"unavailable",message:"Research coverage could not be loaded."}),{status:503,headers});
  }
}
