self.addEventListener("fetch",event=>{
  // Only provide an offline message for pages. Live data and scripts always use the network.
  const {request}=event;
  if (request.mode!=="navigate" || new URL(request.url).origin!==self.location.origin) return;
  event.respondWith(fetch(request).catch(()=>new Response(
    '<!doctype html><html lang="en"><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<title>LORDZPRIZE is offline</title><body style="background:#100f1c;color:#f9f7ff;font:18px system-ui;margin:2rem">'+
    '<main><h1>LORDZPRIZE is offline</h1><p>Reconnect to load the dashboard and current slate data.</p>'+
    '<p><a style="color:#d4baff" href="/">Try again</a></p></main></body></html>',
    {status:503,headers:{"Content-Type":"text/html;charset=utf-8","Cache-Control":"no-store"}}
  )));
});
