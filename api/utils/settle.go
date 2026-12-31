package utils

import "math"

// DistributeAmount distributes an amount among members based on weights
// Returns a map of member ID to their share
func DistributeAmount(total float64, members []Member, getWeight func(Member) float64) map[string]float64 {
	totalPaise := int64(math.Round(total * 100))

	// Calculate weights
	weights := make([]float64, len(members))
	weightSum := 0.0

	for i, m := range members {
		weights[i] = getWeight(m)
		weightSum += weights[i]
	}

	// If all weights are zero, fall back to even split
	if weightSum == 0 {
		for i := range weights {
			weights[i] = 1
		}
		weightSum = float64(len(members))
	}

	// Distribute amount
	distributed := int64(0)
	result := make(map[string]float64)

	for i, m := range members {
		var sharePaise int64
		if i < len(members)-1 {
			// For all but the last member, calculate share
			sharePaise = int64(math.Floor(float64(totalPaise) * weights[i] / weightSum))
		} else {
			// Last member gets the remainder to avoid rounding errors
			sharePaise = totalPaise - distributed
		}

		result[m.ID] = float64(sharePaise) / 100.0
		distributed += sharePaise
	}

	return result
}