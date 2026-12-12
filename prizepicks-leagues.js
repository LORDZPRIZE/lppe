const aliases = new Map([
  ["NCAAF","CFB"], ["NCAAM","CBB"], ["NCAAB","CBB"], ["NCAAW","WCBB"],
  ["COUNTER-STRIKE 2","CS2"], ["DOTA 2","DOTA2"],
  ["CALL OF DUTY","COD"], ["VAL","VALORANT"], ["CSGO","CS2"], ["COUNTER STRIKE 2","CS2"], ["LEAGUE OF LEGENDS","LOL"]
]);

export const leagueLabel = league => ({
  CFB:"College football", CBB:"College basketball", WCBB:"Women’s college basketball",
  SOCCER:"Soccer", TENNIS:"Tennis", LOL:"League of Legends"
})[league] ?? league;

export const commonPrizePicksLeagues = Object.freeze([
  "NBA","NFL","MLB","NHL","WNBA","CFB","CBB","WCBB","SOCCER","TENNIS","PGA","MMA","UFC",
  "NASCAR","F1","CRICKET","CS2","LOL","VALORANT","DOTA2","COD"
]);

export function prizePicksLeague(value) {
  if (typeof value !== "string") return null;
  const code = value.trim().toUpperCase().replace(/\s+/g," ");
  if(code==="CS:GO") return "CS2";
  if (!/^[A-Z0-9][A-Z0-9 ._&+/-]{0,47}$/.test(code)) return null;
  return aliases.get(code) ?? code;
}

export function fillLeagueMenu(menu,rows,defaults=[]) {
  const selected = menu.value;
  const leagues = [...new Set([...defaults,...rows.map(row=>prizePicksLeague(row?.league)).filter(Boolean)])];
  const option = (value,label) => {
    const node = menu.ownerDocument.createElement("option");
    node.value = value;
    node.textContent = label;
    return node;
  };
  menu.replaceChildren(option("all","All leagues"),...leagues.map(code=>option(code,leagueLabel(code))));
  menu.value = leagues.includes(selected) ? selected : "all";
}
