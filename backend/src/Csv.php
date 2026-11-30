<?php

declare(strict_types=1);

namespace Matchpoint;

final class Csv
{
    /**
     * Neutralises a cell that spreadsheet software would read as a formula (CSV injection):
     * text starting with `=`, `+`, `-`, `@`, tab or carriage return gets a leading single quote.
     */
    public static function safeCell(mixed $value): mixed
    {
        if (!is_string($value) || $value === '') return $value;
        return in_array($value[0], ['=', '+', '-', '@', "\t", "\r"], true) ? "'" . $value : $value;
    }
}
