// Moteur de calcul financier partagé

function parseDecimal(value, fieldName) {
    if (
        typeof value !== 'number' &&
        typeof value !== 'string'
    ) {
        throw new Error(`${fieldName} manquant ou invalide.`);
    }

    const normalized = String(value)
        .trim()
        .replace(',', '.');

    if (!/^\d{1,15}(?:\.\d{1,12})?$/.test(normalized)) {
        throw new Error(`${fieldName} invalide.`);
    }

    const [integer, decimal = ''] = normalized.split('.');

    return {
        value: Number(normalized),
        numerator: BigInt(integer + decimal),
        denominator: 10n ** BigInt(decimal.length)
    };
}

// function calculateQuoteLine(item) {
//     if (!item || typeof item !== 'object') {
//         throw new Error('Article invalide.');
//     }

//     const qty = parseDecimal(item.qty, 'Quantité');

//     const unitPrice = parseDecimal(
//         item.unitPrice,
//         'Prix unitaire'
//     );

//     if (qty.value <= 0) {
//         throw new Error(
//             'La quantité doit être supérieure à zéro.'
//         );
//     }

//     const numerator =
//         qty.numerator * unitPrice.numerator * 100n;

//     const denominator =
//         qty.denominator * unitPrice.denominator;

//     // Arrondi au centime supérieur à partir du demi-centime
//     const cents =
//         (numerator + denominator / 2n) / denominator;

//     if (cents > BigInt(Number.MAX_SAFE_INTEGER)) {
//         throw new Error('Montant trop élevé.');
//     }

//     return {
//         qty: qty.value,
//         unitPrice: unitPrice.value,
//         total: Number(cents) / 100
//     };
// }
function calculateQuoteLine(item) {
    if (!item || typeof item !== 'object') {
        throw new Error('Article invalide.');
    }

    const qty = parseDecimal(
        item.qty,
        'Quantité'
    );

    const unitPrice = parseDecimal(
        item.unitPrice ?? item.unit_price,
        'Prix unitaire'
    );

    const discount = parsePercentage(
        item.discountPercent ?? 0,
        'Remise article'
    );

    if (qty.numerator === 0n) {
        throw new Error(
            'La quantité doit être supérieure à zéro.'
        );
    }

    // Calcul exact du montant après remise
    const numerator =
        qty.numerator *
        unitPrice.numerator *
        (100n * discount.denominator - discount.numerator);

    const denominator =
        qty.denominator *
        unitPrice.denominator *
        discount.denominator;

    // Arrondi final au centime
    const cents =
        (numerator + denominator / 2n) / denominator;

    return {
        qty: qty.value,
        unitPrice: unitPrice.value,
        discountPercent: discount.value,
        total: centsToEuros(cents)
    };
}

// function calculateTotals(items, vatRegime, vatRate) {
//     if (!Array.isArray(items) || items.length === 0) {
//         throw new Error('Aucun article fourni.');
//     }

//     if (!['assujetti', 'franchise'].includes(vatRegime)) {
//         throw new Error('Régime TVA invalide.');
//     }

//     let subtotalCents = 0n;

//     for (const item of items) {
//         const line = calculateQuoteLine(item);

//         const cents = Math.round(line.total * 100);

//         if (!Number.isSafeInteger(cents)) {
//             throw new Error('Montant de ligne invalide.');
//         }

//         subtotalCents += BigInt(cents);
//     }

//     let vatCents = 0n;

//     if (vatRegime === 'assujetti') {
//         const rate = parseDecimal(vatRate, 'Taux de TVA');

//         if (rate.numerator > 100n * rate.denominator) {
//             throw new Error('Taux de TVA supérieur à 100 %.');
//         }

//         const numerator = subtotalCents * rate.numerator;
//         const denominator = 100n * rate.denominator;

//         vatCents =
//             (numerator + denominator / 2n) / denominator;
//     }

//     const totalCents = subtotalCents + vatCents;

//     if (totalCents > BigInt(Number.MAX_SAFE_INTEGER)) {
//         throw new Error('Montant total trop élevé.');
//     }

//     return {
//         subtotal: Number(subtotalCents) / 100,
//         vatAmount: Number(vatCents) / 100,
//         total: Number(totalCents) / 100
//     };
// }
// Vérification des pourcentages
function parsePercentage(value, fieldName) {
    const rate = parseDecimal(value, fieldName);

    if (rate.numerator > 100n * rate.denominator) {
        throw new Error(
            `${fieldName} supérieur à 100 %.`
        );
    }

    return rate;
}

// Application d'un pourcentage avec arrondi au centime
function applyPercentage(cents, rate, discount = false) {
    const denominator = 100n * rate.denominator;

    const multiplier = discount
        ? denominator - rate.numerator
        : rate.numerator;

    return (
        cents * multiplier + denominator / 2n
    ) / denominator;
}

// Conversion sécurisée des centimes en euros
function centsToEuros(cents) {
    if (cents < 0n ||
        cents > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new Error('Montant hors limites.');
    }

    return Number(cents) / 100;
}

// Calcul financier commun
function calculateTotals(
    items,
    vatRegime,
    vatRate,
    discountPercent = 0
) {
    if (!Array.isArray(items) || items.length === 0) {
        throw new Error('Aucun article fourni.');
    }

    if (!['assujetti', 'franchise'].includes(vatRegime)) {
        throw new Error('Régime TVA invalide.');
    }

    let originalCents = 0n;

    for (const item of items) {
        const line = calculateQuoteLine(item);
        const cents = Math.round(line.total * 100);

        if (!Number.isSafeInteger(cents)) {
            throw new Error('Montant de ligne invalide.');
        }

        originalCents += BigInt(cents);
    }

    const discount = parsePercentage(
        discountPercent,
        'Remise'
    );

    const subtotalCents = applyPercentage(
        originalCents,
        discount,
        true
    );

    const discountCents = originalCents - subtotalCents;

    let vatCents = 0n;

    if (vatRegime === 'assujetti') {
        const rate = parsePercentage(
            vatRate,
            'Taux de TVA'
        );

        vatCents = applyPercentage(
            subtotalCents,
            rate
        );
    }

    const totalCents = subtotalCents + vatCents;

    return {
        originalSubtotal: centsToEuros(originalCents),
        discountPercent: discount.value,
        discountAmount: centsToEuros(discountCents),
        subtotal: centsToEuros(subtotalCents),
        vatAmount: centsToEuros(vatCents),
        total: centsToEuros(totalCents)
    };
}

// Calcul d'un acompte
function calculateDeposit(subtotal, depositPercent) {
    const amount = parseDecimal(subtotal, 'Montant HT');

    const rate = parsePercentage(
        depositPercent,
        'Acompte'
    );

    const cents = (
        amount.numerator * 100n +
        amount.denominator / 2n
    ) / amount.denominator;

    const depositCents = applyPercentage(cents, rate);

    return centsToEuros(depositCents);
}

module.exports = {
    calculateQuoteLine,
    calculateTotals,
    calculateDeposit
};