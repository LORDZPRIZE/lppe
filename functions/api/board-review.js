// A read-only route for installed and mobile clients. No arbitrary upstream,
// cookies, caller headers, provider refresh or secret bindings.
export async function onRequestGet({request}) {
  const query=new URL(request.url).searchParams;
  const player=query.get("player");
  const headers={"Content-Type":"application/json","Cache-Control":"no-store"};
  if(player!==null&&(player.trim().length<2||player.length>100))
    return Response.json({status:"invalid_query",rows:[]},{status:400,headers});
  const path=player===null?"picks?cached=1":"check?player="+encodeURIComponent(player.trim());
  try {
    const res=await fetch("https://lppe-api.lord-joseph.workers.dev/api/prizepicks/"+path,
      {headers:{Accept:"application/json"},redirect:"manual",cache:"no-store",signal:AbortSignal.timeout(10000)});
    if(res.ok&&res.headers.get("content-type")?.includes("application/json"))
      return new Response(res.body,{headers});
  } catch {}
  return Response.json({status:"unavailable",rows:[]},{status:503,headers});
}
