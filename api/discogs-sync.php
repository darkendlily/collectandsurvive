<?php
/* ==========================================================================
   Collect & Survive — Hourly Live Discogs Sync & Fresh Cover Fetcher
   --------------------------------------------------------------------------
   Called automatically by js/catalogue.js (every hour) OR via a server cron:
     0 * * * * php /path/to/public_html/api/discogs-sync.php

   - Caches the full Discogs inventory for 1 hour (3600s) in api/cache.json.
   - When a Discogs token is set in api/discogs-secret.php (or env var
     DISCOGS_TOKEN), pulls fresh record & CD covers, genres, styles, prices
     and availability directly from the Discogs listings every hour.
   - Uses file locking so concurrent visitors never stampede the Discogs API.
   ========================================================================== */

declare(strict_types=1);

$isCli = (PHP_SAPI === 'cli');
if (!$isCli) {
    header('Content-Type: application/json; charset=utf-8');
    header('X-Content-Type-Options: nosniff');
}

$DISCOGS_USER   = 'CollectSurvive';
$DISCOGS_TOKEN  = '';
$DISCOGS_KEY    = '';
$DISCOGS_SECRET = '';
$CACHE_TTL      = 3600;

$secretFile = __DIR__ . '/discogs-secret.php';
if (is_file($secretFile)) {
    require $secretFile;
}

if ($DISCOGS_TOKEN === '' && getenv('DISCOGS_TOKEN')) {
    $DISCOGS_TOKEN = trim((string) getenv('DISCOGS_TOKEN'));
}
if ($DISCOGS_KEY === '' && getenv('DISCOGS_KEY')) {
    $DISCOGS_KEY = trim((string) getenv('DISCOGS_KEY'));
}
if ($DISCOGS_SECRET === '' && getenv('DISCOGS_SECRET')) {
    $DISCOGS_SECRET = trim((string) getenv('DISCOGS_SECRET'));
}

$hasAuth = ($DISCOGS_TOKEN !== '') || ($DISCOGS_KEY !== '' && $DISCOGS_SECRET !== '');
$cacheFile = __DIR__ . '/cache.json';
$lockFile  = __DIR__ . '/sync.lock';
$dataJson  = dirname(__DIR__) . '/data/products.json';
$dataJs    = dirname(__DIR__) . '/data/products.js';

$force = $isCli || (isset($_GET['force']) && $_GET['force'] === '1');
$minForceInterval = 300; // Protect Discogs rate limit if visitors click Refresh repeatedly

/* ---------- helpers ---------- */
function csGrade(?string $str): string {
    if (!$str) return '';
    static $map = [
        'Mint (M)'               => 'M',
        'Near Mint (NM or M-)'   => 'NM',
        'Very Good Plus (VG+)'   => 'VG+',
        'Very Good (VG)'         => 'VG',
        'Good Plus (G+)'         => 'G+',
        'Good (G)'               => 'G',
        'Fair (F)'               => 'F',
        'Poor (P)'               => 'P',
    ];
    if (isset($map[$str])) return $map[$str];
    if (preg_match('/\(([^)]+)\)\s*$/', $str, $m)) {
        return str_replace(' or M-', '', $m[1]);
    }
    return $str;
}

function csPickImage(?array $r): string {
    if (!$r) return '';
    if (!empty($r['images']) && is_array($r['images'])) {
        foreach ($r['images'] as $img) {
            if (is_array($img) && ($img['type'] ?? '') === 'primary') {
                if (!empty($img['uri'])) return (string) $img['uri'];
                if (!empty($img['uri150'])) return (string) $img['uri150'];
            }
        }
        $first = $r['images'][0] ?? null;
        if (is_array($first)) {
            if (!empty($first['uri'])) return (string) $first['uri'];
            if (!empty($first['uri150'])) return (string) $first['uri150'];
        }
    }
    foreach (['cover_image', 'thumbnail', 'thumb'] as $k) {
        if (!empty($r[$k]) && is_string($r[$k])) return $r[$k];
    }
    return '';
}

function csLoadKnown(string $path): array {
    $known = [];
    if (!is_file($path)) return $known;
    $raw = @file_get_contents($path);
    if (!$raw) return $known;
    $decoded = json_decode($raw, true);
    if (!is_array($decoded) || empty($decoded['items']) || !is_array($decoded['items'])) return $known;
    $cols = $decoded['columns'] ?? null;
    foreach ($decoded['items'] as $row) {
        if (is_array($cols) && isset($row[0])) {
            $o = [];
            foreach ($cols as $i => $c) {
                $o[$c] = $row[$i] ?? null;
            }
        } elseif (is_array($row)) {
            $o = $row;
        } else {
            continue;
        }
        $rid = (int) ($o['releaseId'] ?? 0);
        if (!$rid) continue;
        $prev = $known[$rid] ?? ['genres' => '', 'styles' => '', 'image' => ''];
        $g = is_array($o['genres'] ?? null) ? implode('|', $o['genres']) : (string) ($o['genres'] ?? '');
        $s = is_array($o['styles'] ?? null) ? implode('|', $o['styles']) : (string) ($o['styles'] ?? '');
        $img = (string) ($o['image'] ?? '');
        if ($g !== '') $prev['genres'] = $g;
        if ($s !== '') $prev['styles'] = $s;
        if ($img !== '' && ($prev['image'] === '' || strpos($img, 'http') === 0)) {
            $prev['image'] = $img;
        }
        $known[$rid] = $prev;
    }
    return $known;
}

function csHttpGet(string $url, string $token, string $key, string $secret): array {
    $headers = [
        'User-Agent: CollectAndSurviveShop/2.0 (+https://www.collectandsurvive.co.uk)',
        'Accept: application/vnd.discogs.v2.discogs+json, application/json',
    ];
    if ($token !== '') {
        $headers[] = 'Authorization: Discogs token=' . $token;
    } elseif ($key !== '' && $secret !== '') {
        $headers[] = 'Authorization: Discogs key=' . $key . ', secret=' . $secret;
    }

    $status = 0;
    $remaining = null;
    $body = '';

    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => true,
            CURLOPT_TIMEOUT        => 20,
            CURLOPT_CONNECTTIMEOUT => 10,
            CURLOPT_HTTPHEADER     => $headers,
            CURLOPT_HEADERFUNCTION => function ($ch, $line) use (&$remaining) {
                if (stripos($line, 'X-Discogs-Ratelimit-Remaining:') === 0) {
                    $remaining = (int) trim(substr($line, strlen('X-Discogs-Ratelimit-Remaining:')));
                }
                return strlen($line);
            },
        ]);
        $res = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
        $body = is_string($res) ? $res : '';
    } else {
        $ctx = stream_context_create([
            'http' => [
                'method'        => 'GET',
                'header'        => implode("\r\n", $headers) . "\r\n",
                'timeout'       => 20,
                'ignore_errors' => true,
            ],
        ]);
        $res = @file_get_contents($url, false, $ctx);
        $body = is_string($res) ? $res : '';
        if (isset($http_response_header) && is_array($http_response_header)) {
            foreach ($http_response_header as $h) {
                if (preg_match('#^HTTP/\S+\s+(\d+)#', $h, $m)) {
                    $status = (int) $m[1];
                }
                if (stripos($h, 'X-Discogs-Ratelimit-Remaining:') === 0) {
                    $remaining = (int) trim(substr($h, strlen('X-Discogs-Ratelimit-Remaining:')));
                }
            }
        }
    }

    return ['status' => $status, 'remaining' => $remaining, 'json' => $body ? json_decode($body, true) : null];
}

function csServeCache(string $cacheFile, bool $isCli): void {
    $raw = @file_get_contents($cacheFile);
    if ($raw === false) {
        if ($isCli) {
            fwrite(STDERR, "Cache unreadable\n");
            exit(1);
        }
        http_response_code(503);
        echo json_encode(['error' => 'Cache unavailable']);
        exit;
    }
    if (!$isCli) {
        header('Cache-Control: public, max-age=300');
        echo $raw;
    } else {
        echo "Served fresh cache.\n";
    }
    exit;
}

/* ---------- fast path: fresh cache exists ---------- */
if (is_file($cacheFile)) {
    $age = time() - (int) @filemtime($cacheFile);
    if ($age < $CACHE_TTL && (!$force || $age < $minForceInterval)) {
        csServeCache($cacheFile, $isCli);
    }
}

/* ---------- acquire lock so only one worker refreshes Discogs ---------- */
$lock = @fopen($lockFile, 'c+');
if ($lock) {
    flock($lock, LOCK_EX);
    clearstatcache(true, $cacheFile);
    if (is_file($cacheFile)) {
        $age = time() - (int) @filemtime($cacheFile);
        if ($age < $CACHE_TTL && (!$force || $age < $minForceInterval)) {
            flock($lock, LOCK_UN);
            fclose($lock);
            csServeCache($cacheFile, $isCli);
        }
    }
}

/* ---------- fetch live Discogs inventory ---------- */
$known = csLoadKnown($dataJson);
foreach (csLoadKnown($cacheFile) as $rid => $info) {
    if (!isset($known[$rid])) {
        $known[$rid] = $info;
    } else {
        if ($info['genres'] !== '') $known[$rid]['genres'] = $info['genres'];
        if ($info['styles'] !== '') $known[$rid]['styles'] = $info['styles'];
        if ($info['image'] !== '' && strpos($info['image'], 'http') === 0) {
            $known[$rid]['image'] = $info['image'];
        }
    }
}

$base = 'https://api.discogs.com/users/' . rawurlencode($DISCOGS_USER) . '/inventory?per_page=100&sort=listed&sort_order=desc&status=For%20Sale&page=';
$first = csHttpGet($base . '1', $DISCOGS_TOKEN, $DISCOGS_KEY, $DISCOGS_SECRET);

if ($first['status'] !== 200 || !is_array($first['json'])) {
    if ($lock) { flock($lock, LOCK_UN); fclose($lock); }
    if (is_file($cacheFile)) {
        csServeCache($cacheFile, $isCli);
    }
    if ($isCli) {
        fwrite(STDERR, "Discogs API returned HTTP {$first['status']}\n");
        exit(1);
    }
    http_response_code(502);
    echo json_encode(['error' => 'Discogs API returned HTTP ' . $first['status']]);
    exit;
}

$listings = $first['json']['listings'] ?? [];
$pages = min(40, (int) ($first['json']['pagination']['pages'] ?? 1));

for ($p = 2; $p <= $pages; $p++) {
    if ($first['remaining'] !== null && $first['remaining'] < 5) {
        usleep(1200000);
    }
    $res = csHttpGet($base . $p, $DISCOGS_TOKEN, $DISCOGS_KEY, $DISCOGS_SECRET);
    if ($res['status'] === 200 && is_array($res['json']) && !empty($res['json']['listings'])) {
        $listings = array_merge($listings, $res['json']['listings']);
        $first['remaining'] = $res['remaining'];
    } else {
        break;
    }
}

$listings = array_values(array_filter($listings, static function ($l) {
    return is_array($l) && (empty($l['status']) || $l['status'] === 'For Sale');
}));

/* Enrich brand-new releases (fresh full-res cover + genres + styles) */
$maxReleaseLookups = $isCli ? 200 : 12;
$lookupsDone = 0;
$seenReleases = [];

if ($hasAuth) {
    foreach ($listings as $l) {
        if ($lookupsDone >= $maxReleaseLookups) break;
        $r = $l['release'] ?? [];
        $rid = (int) ($r['id'] ?? 0);
        if (!$rid || isset($seenReleases[$rid])) continue;
        $seenReleases[$rid] = true;

        $listingImg = csPickImage($r);
        $k = $known[$rid] ?? ['genres' => '', 'styles' => '', 'image' => ''];
        $needsGenres = ($k['genres'] === '');
        $needsCover  = ($listingImg === '' && $k['image'] === '');

        if ($needsGenres || $needsCover) {
            usleep(1050000); // Stay politely within Discogs 60 req/min rate limit
            $rel = csHttpGet('https://api.discogs.com/releases/' . $rid, $DISCOGS_TOKEN, $DISCOGS_KEY, $DISCOGS_SECRET);
            $lookupsDone++;
            if ($rel['status'] === 429) break;
            if ($rel['status'] === 200 && is_array($rel['json'])) {
                $rj = $rel['json'];
                $known[$rid] = [
                    'genres' => !empty($rj['genres']) && is_array($rj['genres']) ? implode('|', $rj['genres']) : $k['genres'],
                    'styles' => !empty($rj['styles']) && is_array($rj['styles']) ? implode('|', $rj['styles']) : $k['styles'],
                    'image'  => csPickImage($rj) ?: ($listingImg ?: $k['image']),
                ];
            }
        }
    }
}

$cols = [
    'id', 'releaseId', 'artist', 'title', 'format', 'year',
    'label', 'catno', 'price', 'condition', 'sleeve', 'listed',
    'image', 'genres', 'styles', 'want', 'notes', 'url', 'offers',
];

$rows = [];
$freshCoverCount = 0;

foreach ($listings as $l) {
    $r = is_array($l['release'] ?? null) ? $l['release'] : [];
    $rid = (int) ($r['id'] ?? 0);
    $k = $known[$rid] ?? ['genres' => '', 'styles' => '', 'image' => ''];
    $liveImg = csPickImage($r);
    if ($liveImg !== '') $freshCoverCount++;
    $img = $liveImg !== '' ? $liveImg : ($k['image'] ?? '');

    $rows[] = [
        (int) ($l['id'] ?? 0),
        $rid,
        (string) ($r['artist'] ?? ''),
        (string) ($r['title'] ?? ''),
        (string) ($r['format'] ?? ''),
        (int) ($r['year'] ?? 0),
        (string) ($r['label'] ?? ''),
        (string) ($r['catalog_number'] ?? ''),
        (float) ($l['price']['value'] ?? 0),
        csGrade(isset($l['condition']) ? (string) $l['condition'] : ''),
        csGrade(isset($l['sleeve_condition']) ? (string) $l['sleeve_condition'] : ''),
        (string) ($l['posted'] ?? ''),
        $img,
        (string) ($k['genres'] ?? ''),
        (string) ($k['styles'] ?? ''),
        (int) ($r['stats']['community']['in_wantlist'] ?? 0),
        (string) ($l['comments'] ?? ''),
        (string) ($l['uri'] ?? ''),
        !empty($l['allow_offers']),
    ];
}

$sellerRaw = $listings[0]['seller'] ?? null;
$seller = is_array($sellerRaw) ? [
    'rating'   => $sellerRaw['stats']['rating'] ?? null,
    'total'    => $sellerRaw['stats']['total'] ?? null,
    'payment'  => $sellerRaw['payment'] ?? null,
    'shipping' => $sellerRaw['shipping'] ?? null,
] : null;

$nowMs = (int) round(microtime(true) * 1000);
$payload = [
    'generated'   => gmdate('Y-m-d\TH:i:s\Z'),
    'updatedAt'   => $nowMs,
    'freshCovers' => $hasAuth && $freshCoverCount > 0,
    'currency'    => (string) ($listings[0]['price']['currency'] ?? 'GBP'),
    'seller'      => $seller,
    'columns'     => $cols,
    'items'       => $rows,
];

$encoded = json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
if ($encoded !== false) {
    $tmp = $cacheFile . '.tmp.' . getmypid();
    if (@file_put_contents($tmp, $encoded) !== false) {
        @rename($tmp, $cacheFile);
    }

    /* When run via hourly cron (CLI), also refresh the offline snapshot files in data/ */
    if ($isCli && is_writable(dirname($dataJson))) {
        $snapCols = array_slice($cols, 0, 16);
        $snapRows = array_map(static function ($row) {
            $row[11] = substr((string) $row[11], 0, 10);
            return array_slice($row, 0, 16);
        }, $rows);
        $snap = [
            'generated' => $payload['generated'],
            'currency'  => $payload['currency'],
            'seller'    => $seller ? [
                'rating'  => $seller['rating'],
                'total'   => $seller['total'],
                'payment' => $seller['payment'],
            ] : null,
            'columns'   => $snapCols,
            'items'     => $snapRows,
        ];
        @file_put_contents($dataJson, json_encode($snap, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) . "\n");
        $jsHeader = json_encode([
            'generated' => $snap['generated'],
            'currency'  => $snap['currency'],
            'seller'    => $snap['seller'],
            'columns'   => $snap['columns'],
        ], JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        $jsHeader = preg_replace('/\n\}$/', '', (string) $jsHeader);
        $jsItems = implode(",\n", array_map(static function ($r) {
            return '    ' . json_encode($r, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        }, $snapRows));
        $jsOut = "/* Collect & Survive saved catalogue. Auto-synced {$snap['generated']}. */\n"
            . "window.CS_SNAPSHOT = {$jsHeader},\n  \"items\": [\n{$jsItems}\n  ]\n};\n";
        @file_put_contents($dataJs, $jsOut);
    }
}

if ($lock) {
    flock($lock, LOCK_UN);
    fclose($lock);
}

if ($isCli) {
    echo sprintf(
        "Synced %d Discogs listings (%d fresh covers, %d release lookups).\n",
        count($rows),
        $freshCoverCount,
        $lookupsDone
    );
    exit(0);
}

header('Cache-Control: public, max-age=300');
echo $encoded;
