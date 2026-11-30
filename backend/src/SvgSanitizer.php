<?php

declare(strict_types=1);

namespace Matchpoint;

use DOMAttr;
use DOMDocument;
use DOMElement;
use DOMNode;
use DOMXPath;
use InvalidArgumentException;

/**
 * Allowlist sanitiser for sponsor logos.
 *
 * The SVG is parsed (never with entity substitution or network access). Elements must be
 * allowlisted SVG drawing elements, whatever namespace prefix they use. Unknown attributes are
 * dropped; event handlers, external references and `javascript:` URLs are refused. The caller
 * stores the re-serialised result, never the uploaded bytes.
 */
final class SvgSanitizer
{
    private const SVG_NS = 'http://www.w3.org/2000/svg';
    private const XLINK_NS = 'http://www.w3.org/1999/xlink';
    private const XML_NS = 'http://www.w3.org/XML/1998/namespace';

    /** Editor metadata that is removed with its subtree before checking. */
    private const EDITOR_NAMESPACES = [
        'http://www.inkscape.org/namespaces/inkscape',
        'http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd',
        'http://ns.adobe.com/AdobeIllustrator/10.0/',
        'http://ns.adobe.com/AdobeSVGViewerExtensions/3.0/',
        'http://www.bohemiancoding.com/sketch/ns',
    ];

    private const ELEMENTS = [
        'svg', 'g', 'defs', 'title', 'desc', 'symbol', 'use', 'style',
        'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
        'text', 'tspan', 'textPath',
        'linearGradient', 'radialGradient', 'stop', 'clipPath', 'mask', 'pattern', 'image',
        'filter', 'feBlend', 'feColorMatrix', 'feComponentTransfer', 'feComposite', 'feDropShadow',
        'feFlood', 'feFuncA', 'feFuncB', 'feFuncG', 'feFuncR', 'feGaussianBlur', 'feMerge',
        'feMergeNode', 'feMorphology', 'feOffset',
    ];

    private const ATTRIBUTES = [
        'id', 'class', 'style', 'viewBox', 'width', 'height', 'x', 'y', 'x1', 'y1', 'x2', 'y2',
        'cx', 'cy', 'r', 'rx', 'ry', 'fx', 'fy', 'fr', 'd', 'points', 'pathLength', 'transform',
        'version', 'preserveAspectRatio', 'href',
        'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity',
        'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray',
        'stroke-dashoffset', 'opacity', 'color', 'display', 'visibility', 'overflow',
        'clip-path', 'clip-rule', 'clipPathUnits', 'mask', 'maskUnits', 'maskContentUnits',
        'filter', 'filterUnits', 'primitiveUnits', 'color-interpolation-filters',
        'gradientUnits', 'gradientTransform', 'spreadMethod', 'offset', 'stop-color', 'stop-opacity',
        'patternUnits', 'patternContentUnits', 'patternTransform',
        'font-family', 'font-size', 'font-weight', 'font-style', 'font-variant', 'text-anchor',
        'dominant-baseline', 'alignment-baseline', 'baseline-shift', 'letter-spacing',
        'word-spacing', 'text-decoration', 'dx', 'dy', 'rotate', 'textLength', 'lengthAdjust',
        'startOffset', 'shape-rendering', 'text-rendering', 'image-rendering', 'mix-blend-mode',
        'isolation', 'enable-background', 'type', 'media',
        'in', 'in2', 'result', 'stdDeviation', 'mode', 'values', 'operator', 'k1', 'k2', 'k3', 'k4',
        'flood-color', 'flood-opacity', 'radius', 'tableValues', 'slope', 'intercept', 'amplitude',
        'exponent',
    ];

    /** Raster images may only be embedded, never fetched. */
    private const IMAGE_DATA_URL = '#^data:image/(png|jpe?g|gif|webp);base64,[a-z0-9+/=\s]+$#i';

    /**
     * Returns the sanitised SVG document. Throws InvalidArgumentException with a Dutch message
     * that names what was refused.
     */
    public static function sanitize(string $content): string
    {
        if (preg_match('/<!DOCTYPE|<!ENTITY/i', $content)) {
            throw new InvalidArgumentException('Deze SVG bevat een DOCTYPE of entiteiten en is daarom niet toegestaan.');
        }

        $document = new DOMDocument();
        $previous = libxml_use_internal_errors(true);
        try {
            // No LIBXML_NOENT: entities are never substituted. LIBXML_NONET: nothing is fetched.
            $loaded = $document->loadXML($content, LIBXML_NONET | LIBXML_NOCDATA);
        } finally {
            libxml_clear_errors();
            libxml_use_internal_errors($previous);
        }
        if (!$loaded || !$document->documentElement) {
            throw new InvalidArgumentException('Het bestand is geen geldige SVG.');
        }
        if ($document->doctype !== null) {
            throw new InvalidArgumentException('Deze SVG bevat een DOCTYPE en is daarom niet toegestaan.');
        }
        $root = $document->documentElement;
        if ($root->localName !== 'svg' || $root->namespaceURI !== self::SVG_NS) {
            throw new InvalidArgumentException('Het bestand is geen geldige SVG.');
        }

        // Processing instructions (such as xml-stylesheet) can load external content.
        $xpath = new DOMXPath($document);
        if ($xpath->query('//processing-instruction()')->length > 0) {
            throw new InvalidArgumentException('Deze SVG bevat een verwerkingsinstructie en is daarom niet toegestaan.');
        }
        foreach (iterator_to_array($xpath->query('//comment()')) as $comment) {
            $comment->parentNode?->removeChild($comment);
        }

        self::cleanElement($root);

        $xml = $document->saveXML($root);
        if ($xml === false) throw new InvalidArgumentException('Het bestand is geen geldige SVG.');
        return '<?xml version="1.0" encoding="UTF-8"?>' . "\n" . $xml . "\n";
    }

    private static function cleanElement(DOMElement $element): void
    {
        $name = (string)$element->localName;
        if ($element->namespaceURI !== self::SVG_NS || !in_array($name, self::ELEMENTS, true)) {
            throw new InvalidArgumentException("Het element <{$element->nodeName}> is niet toegestaan in een sponsorlogo.");
        }

        foreach (iterator_to_array($element->attributes) as $attribute) {
            /** @var DOMAttr $attribute */
            self::cleanAttribute($element, $attribute);
        }

        if ($name === 'style') self::assertSafeCss($element->textContent, '<style>');

        foreach (iterator_to_array($element->childNodes) as $child) {
            /** @var DOMNode $child */
            if (!$child instanceof DOMElement) continue;
            if ($child->localName === 'metadata' || in_array($child->namespaceURI, self::EDITOR_NAMESPACES, true)) {
                $element->removeChild($child);
                continue;
            }
            self::cleanElement($child);
        }
    }

    private static function cleanAttribute(DOMElement $element, DOMAttr $attribute): void
    {
        $local = (string)$attribute->localName;
        $namespace = $attribute->namespaceURI;
        $label = "{$attribute->nodeName} op <{$element->localName}>";

        if (str_starts_with(strtolower($local), 'on')) {
            throw new InvalidArgumentException("De SVG bevat een event-handler ({$label}) en is daarom niet toegestaan.");
        }

        $value = self::decoded($attribute->value);
        if (preg_match('/javascript:|vbscript:|data:text|data:application/i', self::compact($value))) {
            throw new InvalidArgumentException("De SVG bevat een uitvoerbare verwijzing ({$label}) en is daarom niet toegestaan.");
        }

        if ($local === 'href' && ($namespace === null || $namespace === self::XLINK_NS)) {
            $reference = trim($value);
            $localReference = str_starts_with($reference, '#');
            $embeddedImage = $element->localName === 'image' && preg_match(self::IMAGE_DATA_URL, $reference);
            if (!$localReference && !$embeddedImage) {
                throw new InvalidArgumentException("De SVG bevat een externe verwijzing ({$label}) en is daarom niet toegestaan.");
            }
            return;
        }

        $known = ($namespace === null && in_array($local, self::ATTRIBUTES, true))
            || ($namespace === self::XML_NS && $local === 'space');
        if (!$known) {
            $element->removeAttributeNode($attribute);
            return;
        }

        self::assertSafeCss($value, $label);
    }

    /** CSS (a style element, a style attribute or a presentation value) may only reference `#id`. */
    private static function assertSafeCss(string $css, string $label): void
    {
        $compact = self::compact(self::decoded($css));
        if (str_contains($compact, '@import') || str_contains($compact, 'expression(') || str_contains($compact, '-moz-binding') || str_contains($compact, 'behavior:')) {
            throw new InvalidArgumentException("De SVG bevat stijlregels die externe inhoud laden ({$label}) en is daarom niet toegestaan.");
        }
        if (preg_match_all('/url\(([^)]*)\)/', $compact, $matches)) {
            foreach ($matches[1] as $target) {
                if (!str_starts_with(trim($target, '\'"'), '#')) {
                    throw new InvalidArgumentException("De SVG bevat een externe verwijzing ({$label}) en is daarom niet toegestaan.");
                }
            }
        }
        if (str_contains($compact, 'javascript:')) {
            throw new InvalidArgumentException("De SVG bevat een uitvoerbare verwijzing ({$label}) en is daarom niet toegestaan.");
        }
    }

    /** Decodes HTML/XML entities and CSS escapes repeatedly, so double encoding does not hide a scheme. */
    private static function decoded(string $value): string
    {
        for ($round = 0; $round < 3; $round++) {
            $next = html_entity_decode($value, ENT_QUOTES | ENT_HTML5, 'UTF-8');
            $next = preg_replace_callback('/\\\\([0-9a-f]{1,6})\s?/i', static fn(array $m): string => mb_chr((int)hexdec($m[1])) ?: '', $next) ?? $next;
            if ($next === $value) break;
            $value = $next;
        }
        return $value;
    }

    /** Lowercase without whitespace or control characters, as browsers ignore them in schemes. */
    private static function compact(string $value): string
    {
        return strtolower((string)preg_replace('/[\x00-\x20\x7f]+/', '', $value));
    }
}
