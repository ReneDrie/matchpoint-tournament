<?php

declare(strict_types=1);

// Compares the structure of two databases on the same server and lists every difference in
// tables, columns, indexes, foreign keys and check constraints. Exit code 0 means identical.
//
//   php bin/schema-diff.php <expected_database> <actual_database>
//
// Typical use: load database/schema.sql into a scratch database, run bin/migrate.php on another,
// and prove that both paths give the same schema.

use Matchpoint\Database;

require dirname(__DIR__) . '/bootstrap.php';

if (PHP_SAPI !== 'cli') exit(1);

[, $expected, $actual] = array_pad($argv, 3, null);
if (!$expected || !$actual) {
    fwrite(STDERR, "Gebruik: php bin/schema-diff.php <verwachte_database> <werkelijke_database>\n");
    exit(2);
}

$db = Database::connect();

function describeSchema(PDO $db, string $schema): array
{
    $result = [];
    $add = static function (string $kind, string $key, string $definition) use (&$result): void {
        $result["{$kind} {$key}"] = $definition;
    };
    $query = static function (string $sql) use ($db, $schema): array {
        $statement = $db->prepare($sql);
        $statement->execute([$schema]);
        return $statement->fetchAll(PDO::FETCH_ASSOC);
    };

    foreach ($query('SELECT TABLE_NAME, ENGINE, TABLE_COLLATION FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?') as $row) {
        $add('table', $row['TABLE_NAME'], "{$row['ENGINE']} {$row['TABLE_COLLATION']}");
    }
    foreach ($query('SELECT TABLE_NAME, COLUMN_NAME, ORDINAL_POSITION, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, EXTRA, COLLATION_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ?') as $row) {
        $add('column', "{$row['TABLE_NAME']}.{$row['COLUMN_NAME']}", implode(' | ', [
            "#{$row['ORDINAL_POSITION']}", $row['COLUMN_TYPE'], $row['IS_NULLABLE'] === 'YES' ? 'NULL' : 'NOT NULL',
            'default=' . ($row['COLUMN_DEFAULT'] ?? 'none'), $row['EXTRA'], (string)$row['COLLATION_NAME'],
        ]));
    }
    $indexes = [];
    foreach ($query('SELECT TABLE_NAME, INDEX_NAME, NON_UNIQUE, SEQ_IN_INDEX, COLUMN_NAME, SUB_PART FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX') as $row) {
        $key = "{$row['TABLE_NAME']}.{$row['INDEX_NAME']}";
        $indexes[$key]['unique'] = (int)$row['NON_UNIQUE'] === 0 ? 'UNIQUE' : 'INDEX';
        $indexes[$key]['columns'][] = $row['COLUMN_NAME'] . ($row['SUB_PART'] ? "({$row['SUB_PART']})" : '');
    }
    foreach ($indexes as $key => $index) $add('index', $key, $index['unique'] . ' (' . implode(', ', $index['columns']) . ')');

    $foreignKeys = [];
    foreach ($query('SELECT k.TABLE_NAME, k.CONSTRAINT_NAME, k.COLUMN_NAME, k.REFERENCED_TABLE_NAME, k.REFERENCED_COLUMN_NAME, r.UPDATE_RULE, r.DELETE_RULE
        FROM information_schema.KEY_COLUMN_USAGE k
        JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME AND r.TABLE_NAME = k.TABLE_NAME
        WHERE k.TABLE_SCHEMA = ? AND k.REFERENCED_TABLE_NAME IS NOT NULL ORDER BY k.TABLE_NAME, k.CONSTRAINT_NAME, k.ORDINAL_POSITION') as $row) {
        $key = "{$row['TABLE_NAME']}.{$row['CONSTRAINT_NAME']}";
        $foreignKeys[$key]['columns'][] = $row['COLUMN_NAME'];
        $foreignKeys[$key]['references'][] = $row['REFERENCED_COLUMN_NAME'];
        $foreignKeys[$key]['rest'] = "{$row['REFERENCED_TABLE_NAME']} ON UPDATE {$row['UPDATE_RULE']} ON DELETE {$row['DELETE_RULE']}";
        $foreignKeys[$key]['table'] = $row['REFERENCED_TABLE_NAME'];
    }
    foreach ($foreignKeys as $key => $foreignKey) {
        $add('foreign key', $key, '(' . implode(', ', $foreignKey['columns']) . ') -> ' . $foreignKey['table'] . ' (' . implode(', ', $foreignKey['references']) . ') ' . substr($foreignKey['rest'], strlen($foreignKey['table']) + 1));
    }
    foreach ($query('SELECT t.TABLE_NAME, c.CONSTRAINT_NAME, c.CHECK_CLAUSE FROM information_schema.CHECK_CONSTRAINTS c
        JOIN information_schema.TABLE_CONSTRAINTS t ON t.CONSTRAINT_SCHEMA = c.CONSTRAINT_SCHEMA AND t.CONSTRAINT_NAME = c.CONSTRAINT_NAME AND t.CONSTRAINT_TYPE = \'CHECK\'
        WHERE c.CONSTRAINT_SCHEMA = ?') as $row) {
        $add('check', "{$row['TABLE_NAME']}.{$row['CONSTRAINT_NAME']}", $row['CHECK_CLAUSE']);
    }
    if (isset($result['table schema_migrations'])) {
        $versions = $db->query('SELECT version FROM `' . str_replace('`', '``', $schema) . '`.schema_migrations ORDER BY version')->fetchAll(PDO::FETCH_COLUMN);
        $add('migrations', 'recorded', implode(', ', $versions));
    }
    ksort($result);
    return $result;
}

$left = describeSchema($db, $expected);
$right = describeSchema($db, $actual);
if (!$left || !$right) {
    fwrite(STDERR, 'Database niet gevonden of leeg: ' . (!$left ? $expected : $actual) . "\n");
    exit(2);
}

$differences = [];
foreach ($left as $key => $definition) {
    if (!array_key_exists($key, $right)) $differences[] = "ontbreekt in {$actual}: {$key}  [{$definition}]";
    elseif ($right[$key] !== $definition) $differences[] = "verschilt: {$key}\n    {$expected}: {$definition}\n    {$actual}: {$right[$key]}";
}
foreach ($right as $key => $definition) {
    if (!array_key_exists($key, $left)) $differences[] = "extra in {$actual}: {$key}  [{$definition}]";
}

if ($differences) {
    echo implode("\n", $differences) . "\n" . count($differences) . " verschil(len).\n";
    exit(1);
}
echo 'Geen verschillen tussen ' . $expected . ' en ' . $actual . ' (' . count($left) . " onderdelen vergeleken).\n";
