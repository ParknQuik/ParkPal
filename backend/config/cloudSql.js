function isCloudSqlConnector(url) {
  return /^\/cloudsql\/[^/:]+:[^/:]+:[^/:]+$/.test(url.searchParams.get('host') || '');
}

function matchesCloudSqlTarget(url, env = process.env) {
  return isCloudSqlConnector(url) &&
    url.searchParams.get('host') === `/cloudsql/${env.CLOUD_SQL_CONNECTION_NAME}` &&
    decodeURIComponent(url.pathname.slice(1)) === env.CLOUD_SQL_DATABASE_NAME;
}

module.exports = { isCloudSqlConnector, matchesCloudSqlTarget };
